using System;
using System.Collections.Generic;
using System.Linq;

namespace ExamApp.Api.Services.BookImport;

/// <summary>Dikdörtgendeki (<c>[x0, x1) × [y0, y1)</c>) koyu piksel sayısı; sayfa dışı kısım sayılmaz.</summary>
public delegate int InkCount(int x0, int y0, int x1, int y1);

/// <summary>
/// Issue #1423: şık kutusunun kenarı yazı satırının ortasından geçmesin. Tespit bir satır kayınca kaydedilen şık görseli yazıyı
/// keser (son satırın alt yarısı sonraki şıkka gider ya da şık harf satırını kaybeder) ve şık sayısı / anahtar tuttuğu için hiçbir
/// işaret düşmezdi. Kenar, mürekkebe bakılarak en yakın boş aralığa taşınır; taşınamayan kenar sorunu
/// <see cref="BookQuestionImportStage"/>'de <c>optionCut</c> ile işaretletir.
/// </summary>
/// <remarks>
/// Kurallar (2363 px genişliğe göre ölçeklenir):
/// <list type="bullet">
/// <item>Kenar satırı ve 4 px üstü / altı yazı içeriyorsa (satırın %0,4–%85'i koyu; sayfa boyu kural çizgisi yazı değildir) kenar
/// yazıyı keser.</item>
/// <item>Asılı girinti varsa (bazı satırlar harf sütunundan içeride başlıyor) harf sütununda başlayan satır yeni şıkkın satırıdır
/// (üstteki şıkkın kendi ilk satırı değilse); kenar satırın üstündeki boşluğa çıkar. Diğer satırlar üstteki şıkkındır; kenar
/// altındaki boşluğa iner.</item>
/// <item>Girinti yoksa satır büyük kısmını tutan tarafa kalır.</item>
/// <item>Sol / sağ kenar dışa doğru ilk boş sütuna gider, komşu şıkkın içine girmez.</item>
/// <item>Aynı yükseklikteki kenarlar (ortak sınır, aynı satırdaki şıklar) birlikte taşınır; taşınan kenarın üzerinden atladığı
/// komşu kenar da onu izler.</item>
/// </list>
/// Boş aralık 120 px içinde yoksa, kesilen satır 100 px'ten uzunsa (görsel), şık 20 px'ten inceliyorsa ya da sonuçta şıklar
/// örtüşüyor / bir kenar hâlâ yazıyı kesiyorsa <c>Cut</c> döner.
/// </remarks>
public static class OptionEdges
{
    private const double TextMin = 0.004;
    private const double ColumnTextMin = 0.01;
    private const double RuleMin = 0.85;

    /// <summary>Şıkların kenarlarını yazı satırlarının dışına taşır; <c>Cut</c>: düzeltilemeyen kenar kaldı.</summary>
    public static (List<LayoutBox> Options, bool Cut) Snap(IReadOnlyList<LayoutBox> options, InkCount ink, int pageWidth, int pageHeight)
    {
        if (options.Count == 0)
            return ([], false);
        var page = new Page(ink, pageWidth, pageHeight);
        var boxes = options.ToArray();
        var cut = SnapRows(page, boxes);
        cut |= SnapColumns(page, boxes);
        return (boxes.ToList(), cut || Overlaps(boxes) || boxes.Any(page.Cuts));
    }

    /// <summary>Kenarlardan biri yazı satırını ya da sütununu kesiyor mu (düzeltmeden, kayıtlı kutuların taraması için).</summary>
    public static bool AnyCut(IReadOnlyList<LayoutBox> options, InkCount ink, int pageWidth, int pageHeight)
    {
        var page = new Page(ink, pageWidth, pageHeight);
        return options.Any(page.Cuts);
    }

    private static bool SnapRows(Page page, LayoutBox[] boxes)
    {
        var cut = false;
        var areaX0 = boxes.Min(b => b.X) + page.Inset;
        var areaX1 = boxes.Max(b => b.Right) - page.Inset;
        var lineLefts = page.Lines(boxes.Min(b => b.Y), boxes.Max(b => b.Bottom), areaX0, areaX1)
            .Select(l => page.LeftInk(l.Top, l.Bottom, areaX0, areaX1))
            .OfType<int>()
            .ToList();
        int? letter = lineLefts.Count > 0 ? lineLefts.Min() : null;
        var indented = letter is { } lx && lineLefts.Any(l => l > lx + page.Tolerance);

        foreach (var cluster in Clusters(boxes))
        {
            var y = cluster[0].Y;
            var x0 = cluster.Min(e => boxes[e.Index].X) + page.Inset;
            var x1 = cluster.Max(e => boxes[e.Index].Right) - page.Inset;
            if (!page.CutsRow(y, x0, x1))
                continue;
            var (top, bottom) = page.LineAt(y, x0, x1);
            if (bottom - top > page.MaxLine)
            {
                cut = true;
                continue;
            }

            bool startsLower;
            if (indented)
            {
                startsLower = IsLetterLine(page, top, bottom, x0, x1, letter!.Value);
                // Üstteki şıkkın kutusunda bu satırdan önce harf satırı yoksa satır onun kendi ilk satırıdır.
                var uppers = cluster.Where(e => !e.Top).Select(e => boxes[e.Index]).ToList();
                if (startsLower && uppers.Count > 0)
                {
                    var upperTop = uppers.Min(b => b.Y);
                    startsLower = page.Lines(upperTop, top - 1, x0, x1).Any(l => IsLetterLine(page, l.Top, l.Bottom, x0, x1, letter.Value));
                }
            }
            else
            {
                startsLower = bottom - y > y - top;
            }

            var target = startsLower ? page.Gap(top - 1, x0, x1, -1) : page.Gap(bottom + 1, x0, x1, 1);
            if (target is not { } t || cluster.Any(e => (e.Top ? boxes[e.Index].Bottom - t : t - boxes[e.Index].Y) < page.MinHeight))
            {
                cut = true;
                continue;
            }

            var moved = cluster.Select(e => e.Index).ToHashSet();
            foreach (var (index, isTop, _) in cluster)
            {
                var b = boxes[index];
                boxes[index] = isTop ? b with { Y = t, Height = b.Bottom - t } : b with { Height = t - b.Y };
            }
            // Kayıtlı kutular arasında boşluk olabilir: taşınan kenarın üzerinden atladığı komşu kenar onu izler.
            for (var j = 0; j < boxes.Length; j++)
            {
                var o = boxes[j];
                if (moved.Contains(j) || Math.Min(o.Right, x1) - Math.Max(o.X, x0) <= 0)
                    continue;
                if (t > y && o.Y >= y && o.Y < t && o.Bottom > t)
                    boxes[j] = o with { Y = t, Height = o.Bottom - t };
                else if (t < y && o.Bottom > t && o.Bottom <= y && o.Y < t)
                    boxes[j] = o with { Height = t - o.Y };
            }
        }
        return cut;
    }

    private static bool IsLetterLine(Page page, int top, int bottom, int x0, int x1, int letter) =>
        page.LeftInk(top, bottom, x0, x1) is { } left && left <= letter + page.Tolerance;

    /// <summary>Yatay kenarlar y'ye göre (3 px tolerans) kümelenir; her kümenin ilk kenarının y'si kümeninkidir.</summary>
    private static List<List<(int Index, bool Top, int Y)>> Clusters(LayoutBox[] boxes)
    {
        var edges = boxes.SelectMany((b, i) => new[] { (Index: i, Top: true, Y: b.Y), (Index: i, Top: false, Y: b.Bottom) })
            .OrderBy(e => e.Y)
            .ToList();
        var clusters = new List<List<(int Index, bool Top, int Y)>>();
        foreach (var edge in edges)
        {
            if (clusters.Count > 0 && Math.Abs(clusters[^1][0].Y - edge.Y) <= 3)
                clusters[^1].Add(edge);
            else
                clusters.Add([edge]);
        }
        return clusters;
    }

    private static bool SnapColumns(Page page, LayoutBox[] boxes)
    {
        var cut = false;
        for (var i = 0; i < boxes.Length; i++)
        {
            foreach (var left in new[] { true, false })
            {
                var b = boxes[i];
                int y0 = b.Y + page.Inset, y1 = b.Bottom - page.Inset;
                var x = left ? b.X : b.Right - 1;
                if (!page.CutsColumn(x, y0, y1))
                    continue;
                // Aynı satırdaki komşu şıkkın kenarı sınırdır.
                var sameRow = boxes.Where((o, j) => j != i && o.Y < b.Bottom && o.Bottom > b.Y).ToList();
                int? limit = left
                    ? sameRow.Where(o => o.Right <= b.X + 2).Select(o => (int?)o.Right).Max()
                    : sameRow.Where(o => o.X >= b.Right - 2).Select(o => (int?)o.X).Min();
                int? found = null;
                for (var d = 1; d < page.MaxShift; d++)
                {
                    var xx = left ? x - d : x + d;
                    if (limit is { } l && (left ? xx < l : xx > l))
                        break;
                    if (page.ColumnBlank(xx, y0, y1))
                    {
                        found = xx;
                        break;
                    }
                }
                if (found is not { } f)
                {
                    cut = true;
                    continue;
                }
                boxes[i] = left ? b with { X = f, Width = b.Right - f } : b with { Width = f - b.X + 1 };
            }
        }
        return cut;
    }

    private static bool Overlaps(LayoutBox[] boxes)
    {
        for (var i = 0; i < boxes.Length; i++)
        {
            for (var j = i + 1; j < boxes.Length; j++)
            {
                var a = boxes[i];
                var b = boxes[j];
                if (Math.Min(a.Right, b.Right) - Math.Max(a.X, b.X) > 2 && Math.Min(a.Bottom, b.Bottom) - Math.Max(a.Y, b.Y) > 2)
                    return true;
            }
        }
        return false;
    }

    private sealed class Page(InkCount ink, int width, int height)
    {
        private readonly double _scale = width / BookQuestionLayout.BaseWidth;

        private int Scaled(double px, int min = 1) => Math.Max(min, (int)Math.Round(px * _scale));

        public int Probe => Scaled(4, 2);
        public int Inset => Scaled(6, 2);
        public int MaxShift => Scaled(120);
        public int Tolerance => Scaled(12);
        public int MinHeight => Scaled(20);
        public int MaxLine => Scaled(100);

        private double RowFraction(int y, int x0, int x1) =>
            y < 0 || y >= height || x1 <= x0 ? 0 : (double)ink(x0, y, x1, y + 1) / (x1 - x0);

        private bool RowText(int y, int x0, int x1) => RowFraction(y, x0, x1) is >= TextMin and <= RuleMin;

        /// <summary>Boş satır: en fazla bir koyu piksel ya da kural çizgisi.</summary>
        public bool RowBlank(int y, int x0, int x1)
        {
            if (y < 0 || y >= height || x1 <= x0)
                return false;
            var count = ink(x0, y, x1, y + 1);
            return count < 2 || (double)count / (x1 - x0) > RuleMin;
        }

        private double ColumnFraction(int x, int y0, int y1) =>
            x < 0 || x >= width || y1 <= y0 ? 0 : (double)ink(x, y0, x + 1, y1) / (y1 - y0);

        private bool ColumnText(int x, int y0, int y1) => ColumnFraction(x, y0, y1) is >= ColumnTextMin and <= RuleMin;

        public bool ColumnBlank(int x, int y0, int y1)
        {
            if (x < 0 || x >= width || y1 <= y0)
                return false;
            var count = ink(x, y0, x + 1, y1);
            return count < 2 || (double)count / (y1 - y0) > RuleMin;
        }

        public bool CutsRow(int y, int x0, int x1) =>
            RowText(y - Probe, x0, x1) && RowText(y, x0, x1) && RowText(y + Probe, x0, x1);

        public bool CutsColumn(int x, int y0, int y1) =>
            ColumnText(x - Probe, y0, y1) && ColumnText(x, y0, y1) && ColumnText(x + Probe, y0, y1);

        public bool Cuts(LayoutBox b)
        {
            int x0 = b.X + Inset, x1 = b.Right - Inset, y0 = b.Y + Inset, y1 = b.Bottom - Inset;
            return CutsRow(b.Y, x0, x1) || CutsRow(b.Bottom - 1, x0, x1) || CutsColumn(b.X, y0, y1) || CutsColumn(b.Right - 1, y0, y1);
        }

        /// <summary>y'deki yazı satırının üst / alt sınırı (boş satıra kadar, en fazla <see cref="MaxShift"/>).</summary>
        public (int Top, int Bottom) LineAt(int y, int x0, int x1)
        {
            var top = y;
            while (top > 0 && !RowBlank(top - 1, x0, x1) && y - top < MaxShift)
                top--;
            var bottom = y;
            while (bottom < height - 1 && !RowBlank(bottom + 1, x0, x1) && bottom - y < MaxShift)
                bottom++;
            return (top, bottom);
        }

        /// <summary>Satırın ilk mürekkepli sütunu; satır boyu dikey çizgi (çerçeve) sayılmaz.</summary>
        public int? LeftInk(int top, int bottom, int x0, int x1)
        {
            var rows = bottom - top + 1;
            for (var x = Math.Max(0, x0); x < Math.Min(width, x1); x++)
            {
                var count = ink(x, top, x + 1, bottom + 1);
                if (count >= 1 && count < rows * 0.95)
                    return x;
            }
            return null;
        }

        /// <summary>[y0, y1) aralığındaki yazı satırları (en az <see cref="Probe"/> yüksek).</summary>
        public List<(int Top, int Bottom)> Lines(int y0, int y1, int x0, int x1)
        {
            var lines = new List<(int, int)>();
            var y = y0;
            while (y < y1)
            {
                if (RowBlank(y, x0, x1))
                {
                    y++;
                    continue;
                }
                var top = y;
                while (y < y1 && !RowBlank(y, x0, x1))
                    y++;
                if (y - top >= Probe)
                    lines.Add((top, y - 1));
            }
            return lines;
        }

        /// <summary>y'den <paramref name="direction"/> yönünde ilk boş satır aralığının ortası; <see cref="MaxShift"/> içinde yoksa null.</summary>
        public int? Gap(int y, int x0, int x1, int direction)
        {
            for (var d = 0; d < MaxShift; d++)
            {
                var yy = y + direction * d;
                if (!RowBlank(yy, x0, x1))
                    continue;
                int a = yy, b = yy;
                while (RowBlank(a - 1, x0, x1) && yy - a < MaxShift)
                    a--;
                while (RowBlank(b + 1, x0, x1) && b - yy < MaxShift)
                    b++;
                return (int)Math.Floor((a + b) / 2d);
            }
            return null;
        }
    }
}
