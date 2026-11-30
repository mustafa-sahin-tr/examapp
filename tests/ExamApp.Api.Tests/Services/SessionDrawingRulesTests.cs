using ExamApp.Api.Services.Worksheets;
using Shouldly;

namespace ExamApp.Api.Tests.Services;

/// <summary>
/// Soru görselinin kenar boşluğuna çizilen karalama görsele göre eksi koordinat taşır; kayıtta atılmamalı.
/// Bizim ürettiğimiz biçim dışındaki yol yine atılır.
/// </summary>
public class SessionDrawingRulesTests
{
    [Fact]
    public void Sanitize_KeepsInkWithNegativeCoordinates()
    {
        var (ink, _) = SessionDrawingRules.Sanitize(["M-40 -12L-35 -10L1200 30", "red:M-5 3L10 3"], []);

        ink.ShouldBe(["M-40 -12L-35 -10L1200 30", "red:M-5 3L10 3"]);
    }

    [Fact]
    public void Sanitize_DropsPathsOutsideTheStrokeFormat()
    {
        var (ink, strokes) = SessionDrawingRules.Sanitize(["M1 2C3 4 5 6 7 8", "purple:M1 2L3 4", "M1 2L3 4"], ["<script>", "M0 0L1 1"]);

        ink.ShouldBe(["M1 2L3 4"]);
        strokes.ShouldBe(["M0 0L1 1"]);
    }
}
