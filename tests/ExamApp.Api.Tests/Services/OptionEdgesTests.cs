using ExamApp.Api.Services.BookImport;

namespace ExamApp.Api.Tests.Services;

/// <summary>Issue #1423: şık kenarı yazı satırının ortasından geçmez; taşınamayan kenar işaretlenir.</summary>
public class OptionEdgesTests
{
    private const int Width = 2363;
    private const int Height = 3300;

    private static LayoutBox B(int x, int y, int w, int h) => new(x, y, w, h);

    /// <summary>Yazı bantları yarı yoğun (dama): satırın ve sütunun bir kısmı koyu, dikey çerçeve çizgisi sayılmaz.</summary>
    private static InkCount Ink(params (int X0, int Y0, int X1, int Y1)[] bands) => (x0, y0, x1, y1) =>
    {
        var count = 0;
        foreach (var b in bands)
        {
            for (var y = Math.Max(y0, b.Y0); y < Math.Min(y1, b.Y1); y++)
            {
                for (var x = Math.Max(x0, b.X0); x < Math.Min(x1, b.X1); x++)
                {
                    if ((x + y) % 2 == 0)
                        count++;
                }
            }
        }
        return count;
    };

    /// <summary>Asılı girintili dört şık: harf satırı x 120'den, devam satırı x 170'ten; satırlar 40 px, aralar 20 px (bant sonu hariç).</summary>
    private static readonly InkCount Indented = Ink(
        (120, 500, 900, 540), (170, 560, 900, 600), // A
        (120, 620, 900, 660),                       // B
        (120, 680, 900, 720), (170, 740, 900, 780), // C
        (120, 800, 900, 840));                      // D

    [Fact]
    public void An_edge_through_a_continuation_line_moves_below_it()
    {
        // A/B sınırı A'nın ikinci satırını, C/D sınırı C'nin ikinci satırını kesiyor.
        var (options, cut) = OptionEdges.Snap(
            [B(100, 480, 900, 100), B(100, 580, 900, 90), B(100, 670, 900, 90), B(100, 760, 900, 90)], Indented, Width, Height);

        cut.ShouldBeFalse();
        options.Select(o => (o.Y, o.Bottom)).ShouldBe([(480, 609), (609, 670), (670, 789), (789, 850)]);
    }

    [Fact]
    public void An_edge_through_the_next_options_letter_line_moves_above_it()
    {
        var (options, cut) = OptionEdges.Snap(
            [B(100, 480, 900, 150), B(100, 630, 900, 40), B(100, 670, 900, 120), B(100, 790, 900, 60)], Indented, Width, Height);

        cut.ShouldBeFalse();
        options[0].Bottom.ShouldBe(609);
        options[1].Y.ShouldBe(609);
    }

    [Fact]
    public void A_letter_line_that_is_the_upper_options_first_line_stays_with_it()
    {
        // C kutusu harf satırının hemen üstünde başlıyor ve onu ortadan kesiyor: satır C'nindir, sınır aşağı iner.
        var ink = Ink((120, 500, 900, 540), (170, 560, 900, 600), (120, 680, 900, 720), (120, 800, 900, 840));

        var (options, cut) = OptionEdges.Snap([B(100, 480, 900, 140), B(100, 670, 900, 30), B(100, 700, 900, 150)], ink, Width, Height);

        cut.ShouldBeFalse();
        options[1].Bottom.ShouldBe(options[2].Y);
        options[1].Bottom.ShouldBeInRange(721, 799);
    }

    [Fact]
    public void Without_an_indent_the_line_goes_to_the_side_holding_most_of_it()
    {
        var ink = Ink((120, 500, 900, 540), (120, 560, 900, 600), (120, 620, 900, 660));

        // Sınır 590: satırın (560–600) büyük kısmı üstte → aşağıdaki boşluğa.
        var (options, cut) = OptionEdges.Snap([B(100, 480, 900, 110), B(100, 590, 900, 80)], ink, Width, Height);

        cut.ShouldBeFalse();
        options.Select(o => (o.Y, o.Bottom)).ShouldBe([(480, 609), (609, 670)]);
    }

    [Fact]
    public void A_left_edge_through_the_letter_moves_out_to_the_first_blank_column()
    {
        var ink = Ink((120, 500, 900, 540));

        var (options, cut) = OptionEdges.Snap([B(140, 490, 800, 60)], ink, Width, Height);

        cut.ShouldBeFalse();
        options.ShouldBe([B(119, 490, 821, 60)]);
    }

    [Fact]
    public void An_edge_through_a_picture_is_flagged_and_left_alone()
    {
        var ink = Ink((100, 400, 900, 700));
        LayoutBox[] boxes = [B(100, 390, 900, 160), B(100, 550, 900, 160)];

        var (options, cut) = OptionEdges.Snap(boxes, ink, Width, Height);

        cut.ShouldBeTrue();
        options.ShouldBe(boxes);
    }

    [Fact]
    public void A_printed_rule_line_is_not_text()
    {
        // Şıkları ayıran tam genişlikte kural çizgisi (dolu) sınırda: kesim yok.
        InkCount rule = (x0, y0, x1, y1) =>
            Math.Max(0, Math.Min(x1, 1100) - Math.Max(x0, 0)) * Math.Max(0, Math.Min(y1, 553) - Math.Max(y0, 547));
        LayoutBox[] boxes = [B(100, 480, 900, 70), B(100, 550, 900, 70)];

        OptionEdges.AnyCut(boxes, rule, Width, Height).ShouldBeFalse();
        OptionEdges.Snap(boxes, rule, Width, Height).Options.ShouldBe(boxes);
    }

    [Fact]
    public void Prepare_moves_cut_edges_grows_the_question_and_reports_a_cut_it_could_not_fix()
    {
        // Dolgu A'nın alt kenarını (570) ve B'nin tepesini (590) A'nın ikinci satırına (560–600), B'nin alt kenarını B'nin ikinci satırına koyar.
        var ink = Ink((120, 500, 900, 540), (170, 560, 900, 600), (120, 620, 900, 660), (170, 670, 900, 710));
        var question = new LayoutQuestion(B(100, 300, 900, 300), [B(100, 495, 800, 50), B(100, 615, 800, 50)]);

        var prepared = BookQuestionLayout.Prepare(question, Width, Height, inkCount: ink);

        prepared.OptionCut.ShouldBeFalse();
        prepared.Options.Select(o => (o.Y, o.Bottom)).ShouldBe([(470, 609), (609, 770)]);
        prepared.Box.Bottom.ShouldBe(770);
        BookQuestionLayout.Prepare(question, Width, Height).Options[0].Bottom.ShouldBe(570); // eski davranış: kenar A'nın ikinci satırında

        var picture = BookQuestionLayout.Prepare(new LayoutQuestion(B(100, 300, 900, 600), [B(100, 400, 800, 140), B(100, 560, 800, 140)]),
            Width, Height, inkCount: Ink((100, 420, 900, 690)));
        picture.OptionCut.ShouldBeTrue();
    }

    [Fact]
    public void Layout_save_accepts_choices_inside_the_question_and_the_page_only()
    {
        var question = new LayoutBox(100, 100, 600, 400);
        QuestionLayoutService.Valid(question, [new LayoutBox(100, 300, 600, 50), new LayoutBox(100, 350, 600, 50)], 1000, 1400).ShouldBeTrue();
        QuestionLayoutService.Valid(question, [new LayoutBox(100, 300, 600, 50), new LayoutBox(100, 480, 600, 50)], 1000, 1400).ShouldBeFalse();
        QuestionLayoutService.Valid(new LayoutBox(500, 100, 600, 400), [new LayoutBox(500, 300, 600, 50)], 1000, 1400).ShouldBeFalse();
        QuestionLayoutService.Valid(question, [new LayoutBox(100, 300, 600, 4)], 1000, 1400).ShouldBeFalse();
    }
}
