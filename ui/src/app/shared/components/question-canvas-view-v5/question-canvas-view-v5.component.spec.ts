import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';

import { QuestionCanvasViewComponentv5 } from './question-canvas-view-v5.component';
import { AnswerChoice, QuestionRegion } from '../../../models/draws';
import { translocoTestingModule } from '../../testing/transloco-testing';

/**
 * calculateBestLayout unit testleri (issue #70 / #69).
 *
 * Fixture'lar docs/question-layout-algorithm-analysis.md §3'teki 10 gerçek soru örneğine
 * dayanır. Doküman bazı satırlarda örnek hesaplamayı basitleştirerek anlatır (ör. aW=20+width
 * yerine sadece width kullanır) — bu yüzden aynı `layout` sonucunu üretecek şekilde `answers[].width`
 * değerleri, gerçek koddaki formülle (aW = 20 + maxAns.width, tolerans %10) doğrulanarak seçildi.
 * Sapma olan satırlarda (7274, 7277) neden/varsayım test içinde yorumla belirtildi.
 */
function buildAnswer(id: number, label: string, width: number): AnswerChoice {
    return {
        id,
        label,
        width,
        x: 0,
        y: 0,
        height: 40,
        imageUrl: `answer-${id}.jpg`,
    };
}

function buildRegion(overrides: Partial<QuestionRegion> & {
    width: number;
    height: number;
    answers: AnswerChoice[];
}): QuestionRegion {
    return {
        id: 1,
        name: 'question',
        x: 0,
        y: 0,
        passageId: '',
        imageId: 'img-1',
        imageUrl: 'question.jpg',
        exampleAnswer: null,
        isExample: false,
        ...overrides,
    };
}

function fourEqualAnswers(width: number): AnswerChoice[] {
    return [
        buildAnswer(1, 'A', width),
        buildAnswer(2, 'B', width),
        buildAnswer(3, 'C', width),
        buildAnswer(4, 'D', width),
    ];
}

describe('QuestionCanvasViewComponentv5', () => {
    let component: QuestionCanvasViewComponentv5;
    let fixture: ComponentFixture<QuestionCanvasViewComponentv5>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [translocoTestingModule(), QuestionCanvasViewComponentv5],
        }).compileComponents();

        fixture = TestBed.createComponent(QuestionCanvasViewComponentv5);
        component = fixture.componentInstance;
    });

    it('should create', () => {
        expect(component).toBeTruthy();
    });

    describe('answer selection (keyboard/aria)', () => {
        function setRegionWithTwoAnswers(): QuestionRegion {
            const region = buildRegion({
                width: 586,
                height: 513,
                answers: [buildAnswer(1, 'A', 300), buildAnswer(2, 'B', 300)],
            });
            component.questionRegion = region;
            fixture.detectChanges();
            return region;
        }

        it('selectAnswer_ByIndex_SetsIsSelectedTrueForChosenAnswerOnly', () => {
            setRegionWithTwoAnswers();

            component.selectAnswer(0);

            const [first, second] = component.sortedAnswers;
            expect(component.isSelected(first)).toBe(true);
            expect(component.isSelected(second)).toBe(false);
        });

        it('selectedChoiceWhileSolving_LooksSelectedNotCorrectAndShowsMark', () => {
            component.questionRegion = buildRegion({ width: 800, height: 400, answers: fourEqualAnswers(100) });
            fixture.detectChanges();
            component.selectAnswer(1);
            fixture.detectChanges();

            const card = fixture.nativeElement.querySelectorAll('.qcv4-answer-card')[1] as HTMLElement;
            expect(card.classList).toContain('is-selected');
            expect(card.classList).not.toContain('is-correct');
            expect(card.querySelector('.qcv4-answer-check')).toBeTruthy();
            // #841: renk tek ipucu değil — dolu harf yuvarlağı seçilen şıkkın harfini taşır.
            expect(card.querySelector('.qcv4-answer-check__letter')?.textContent?.trim()).toBe('B');
            expect(fixture.nativeElement.querySelectorAll('.qcv4-answer-check').length).toBe(1);
        });

        it('selectAnswer_Called_EmitsChoiceSelectedWithChosenAnswer', () => {
            setRegionWithTwoAnswers();
            const emitted = vi.fn().mockName('choiceSelected');
            component.choiceSelected.subscribe(emitted);

            component.selectAnswer(1);

            const [, second] = component.sortedAnswers;
            expect(emitted).toHaveBeenCalledWith(second);
        });

        it('answerCard_KeyboardEnter_TriggersSameSelectionAsClick', () => {
            setRegionWithTwoAnswers();

            const cards = fixture.debugElement.queryAll(By.css('.qcv4-answer-card'));
            expect(cards.length).toBe(2);
            expect(cards[0].attributes['role']).toBe('button');
            expect(cards[0].attributes['tabindex']).toBe('0');

            cards[0].triggerEventHandler('keydown.enter', {});
            fixture.detectChanges();

            const [first] = component.sortedAnswers;
            expect(component.isSelected(first)).toBe(true);
            expect(cards[0].attributes['aria-pressed']).toBe('true');
        });
    });

    describe('calculateBestLayout', () => {
        // Doküman id: 7540 — qW×qH 633×1711, oran 0.37, maxAnsW 605
        it('calculateBestLayout_VeryTallQuestionRatioBelow0_6_ReturnsSide1Col', () => {
            const region = buildRegion({
                width: 633,
                height: 1711,
                answers: fourEqualAnswers(605),
            });

            const result = (component as any).calculateBestLayout(region);

            expect(result.layout).toBe('side-1col');
            expect(result.answerMinWidth).toBe(20 + 605);
        });

        // Doküman id: 7957 — qW×qH 471×810, oran 0.58, maxAnsW 157
        it('calculateBestLayout_TallQuestionRatioJustBelow0_6_ReturnsSide1Col', () => {
            const region = buildRegion({
                width: 471,
                height: 810,
                answers: fourEqualAnswers(157),
            });

            const result = (component as any).calculateBestLayout(region);

            expect(result.layout).toBe('side-1col');
            expect(result.answerMinWidth).toBe(20 + 157);
        });

        // Doküman id: 7274 — oran 0.69, "effectiveHeight > 800" eşiği side-1col'u zorluyor.
        // Varsayım: gerçek height/sanitizedHeight çiftini yakalayamadığımız için, eşiğin bizzat
        // sanitizedHeight fallback'i üzerinden tetiklendiğini kanıtlamak amacıyla region.height'ı
        // bilerek 800'ün altında (700) kurduk; sanitizedHeight'ı dokümandaki efektif yüksekliğe (846)
        // eşitledik. Bu sayede test hem oranı (585/846≈0.69) hem eşiği (846>800) doğru tetikliyor ve
        // sanitizedHeight fallback'inin gerçekten kullanıldığını (height değil) ispatlıyor: height=700
        // kullanılsaydı sonuç side-2col olurdu.
        it('calculateBestLayout_SanitizedHeightOverridesRawHeightAbove800_ReturnsSide1ColInsteadOfSide2Col', () => {
            const region = buildRegion({
                width: 585,
                height: 700,
                sanitizedHeight: 846,
                answers: fourEqualAnswers(300),
            });

            const result = (component as any).calculateBestLayout(region);

            expect(result.layout).toBe('side-1col');
        });

        it('calculateBestLayout_WithoutSanitizedHeightOverrideSameRatioBelow800_ReturnsSide2Col', () => {
            // Kontrol testi: sanitizedHeight verilmezse (effectiveHeight=700<800) aynı oran side-2col'a düşer.
            const region = buildRegion({
                width: 585,
                height: 700,
                answers: fourEqualAnswers(300),
            });

            const result = (component as any).calculateBestLayout(region);

            expect(result.layout).toBe('side-2col');
        });

        // Doküman id: 7343 — qW×qH 583×606, oran 0.96, maxAnsW 276
        it('calculateBestLayout_NearSquareRatioBetween0_6And1_1_ReturnsSide2Col', () => {
            const region = buildRegion({
                width: 583,
                height: 606,
                answers: fourEqualAnswers(276),
            });

            const result = (component as any).calculateBestLayout(region);

            expect(result.layout).toBe('side-2col');
            expect(result.answerMinWidth).toBe(20 + 276);
        });

        // Doküman id: 7255 — qW×qH 590×541, oran 1.09 (1.1 eşiğinin hemen altı), maxAnsW 417
        it('calculateBestLayout_RatioJustBelow1_1WithWideAnswers_ReturnsSide2Col', () => {
            const region = buildRegion({
                width: 590,
                height: 541,
                answers: fourEqualAnswers(417),
            });

            const result = (component as any).calculateBestLayout(region);

            expect(result.layout).toBe('side-2col');
        });

        // Doküman id: 7256 — qW×qH 586×513, oran 1.14, maxAnsW 580 (şıklar soru genişliği kadar geniş)
        it('calculateBestLayout_RatioJustAbove1_1WithAnswersAsWideAsQuestion_ReturnsTop4Row', () => {
            const region = buildRegion({
                width: 586,
                height: 513,
                answers: fourEqualAnswers(580),
            });

            const result = (component as any).calculateBestLayout(region);

            expect(result.layout).toBe('top-4row');
        });

        // Doküman id: 7301 — qW×qH 583×489, oran 1.19, şıklar dar (74-82px, maxAnsW 82)
        it('calculateBestLayout_HorizontalQuestionWithNarrowAnswers_ReturnsTop1Row', () => {
            const region = buildRegion({
                width: 583,
                height: 489,
                answers: [
                    buildAnswer(1, 'A', 74),
                    buildAnswer(2, 'B', 78),
                    buildAnswer(3, 'C', 80),
                    buildAnswer(4, 'D', 82),
                ],
            });

            const result = (component as any).calculateBestLayout(region);

            // aW = 20+82 = 102; totalWidth4 = 102*4+36 = 444 < 583 -> 4 şık yan yana sığar
            expect(result.layout).toBe('top-1row');
            expect(result.answerMinWidth).toBe(102);
        });

        // Doküman id: 7259 — qW×qH 594×470, oran 1.26, şıklar [202,202,342,342] -> maxAns=342
        // v1 (ölü kod) ilk şıkkın genişliğini (202) baz alıp yanlışlıkla top-2col seçerdi;
        // aktif kod maxAns kullandığı için top-4row seçmeli (bkz. analiz dokümanı §4).
        it('calculateBestLayout_UnequalAnswerWidthsUsesMaxNotFirst_ReturnsTop4Row', () => {
            const region = buildRegion({
                width: 594,
                height: 470,
                answers: [
                    buildAnswer(1, 'A', 202),
                    buildAnswer(2, 'B', 202),
                    buildAnswer(3, 'C', 342),
                    buildAnswer(4, 'D', 342),
                ],
            });

            const result = (component as any).calculateBestLayout(region);

            expect(result.layout).toBe('top-4row');
            expect(result.answerMinWidth).toBe(20 + 342);
        });

        // Doküman id: 7277 — qW×qH 1257×582, oran 2.16, maxAnsW ~317 (dokümanın kendi hesap
        // satırı "4×317+36=1304" der ama gerçek formülle, aW=20+317=337 alınırsa totalWidth4=1384
        // olur ve qW*1.1=1382.7'yi az farkla aşıp top-2row'a düşerdi — dokümanın v2 sonuç sütunu
        // (top-1row) ile kendi ara-hesap satırındaki yuvarlama arasında küçük bir tutarsızlık var.
        // Ara-hesabı değil, doğrulanmış nihai sonucu (top-1row) esas aldık; bunu üretecek şekilde
        // maxAnsW'yi 300'e (317'nin biraz altına, aynı "yaklaşık 317" bandında) ayarladık.
        it('calculateBestLayout_VeryWideQuestionFourAnswersFitWithTolerance_ReturnsTop1Row', () => {
            const region = buildRegion({
                width: 1257,
                height: 582,
                answers: fourEqualAnswers(300),
            });

            const result = (component as any).calculateBestLayout(region);

            expect(result.layout).toBe('top-1row');
        });

        // Doküman id: 7264 — qW×qH 594×225, oran 2.64, maxAnsW ~283 (+ passage, layout kararını etkilemiyor)
        it('calculateBestLayout_WideShortQuestionTwoAnswersFitButNotFour_ReturnsTop2Row', () => {
            const region = buildRegion({
                width: 594,
                height: 225,
                answers: fourEqualAnswers(283),
            });

            const result = (component as any).calculateBestLayout(region);

            expect(result.layout).toBe('top-2row');
            expect(result.answerMinWidth).toBe(20 + 283);
        });
    });

    // issue #776: yüksek çözünürlüklü kırpmalarda kaynak piksel cinsinden hesaplanan kenar boşluğu
    // ekrana piksel olarak yazılınca şıklar sağa itiliyor, genişlikleri sıfıra iniyordu.
    describe('high-resolution crops (issue #776)', () => {
        const CONTAINER_WIDTH = 700;

        function svgUrl(width: number, height: number): string {
            const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#ccc"/></svg>`;
            return `data:image/svg+xml,${encodeURIComponent(svg)}`;
        }

        async function renderCrop(qW: number, qH: number, answerWidth: number): Promise<HTMLElement> {
            const host = fixture.nativeElement as HTMLElement;
            host.style.display = 'block';
            host.style.width = `${CONTAINER_WIDTH}px`;

            component.questionRegion = buildRegion({
                width: qW,
                height: qH,
                imageUrl: svgUrl(qW, qH),
                answers: fourEqualAnswers(answerWidth).map((a) => ({ ...a, imageUrl: svgUrl(answerWidth, 40) })),
            });
            fixture.detectChanges();

            const images = Array.from(host.querySelectorAll('img'));
            await Promise.all(images.map((img) => img.decode()));
            component.updateVisualScale();
            fixture.detectChanges();
            return host;
        }

        function expectEverythingInside(host: HTMLElement, minAnswerWidth: number): void {
            const { left, right } = host.getBoundingClientRect();
            const question = host.querySelector('.qcv4-question-image')!.getBoundingClientRect();
            expect(question.left).toBeGreaterThanOrEqual(left);
            expect(question.right).toBeLessThanOrEqual(right);

            const answers = Array.from(host.querySelectorAll('.qcv4-answer-image'));
            expect(answers.length).toBe(4);
            for (const answer of answers) {
                const rect = answer.getBoundingClientRect();
                expect(rect.left).toBeGreaterThanOrEqual(left);
                expect(rect.right).toBeLessThanOrEqual(right);
                expect(rect.width).toBeGreaterThanOrEqual(minAnswerWidth);
            }
            expect(host.querySelector('.qcv4-container')!.scrollWidth).toBeLessThanOrEqual(CONTAINER_WIDTH);
        }

        it('narrowChoicesOnWideCrop_Top1Row_KeepsChoicesVisibleWithReadableWidth', async () => {
            const host = await renderCrop(3800, 800, 320);

            expect(component.currentLayout()).toBe('top-1row');
            expectEverythingInside(host, 40);
        });

        it('narrowChoicesOnWideCrop_Top2Row_KeepsChoicesVisibleWithReadableWidth', async () => {
            const host = await renderCrop(4500, 1000, 1300);

            expect(component.currentLayout()).toBe('top-2row');
            expectEverythingInside(host, 40);
        });
    });

    describe('layout from available space (issue #778)', () => {
        function svgUrl(width: number, height: number): string {
            const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#ccc"/></svg>`;
            return `data:image/svg+xml,${encodeURIComponent(svg)}`;
        }

        function tallRegion(): QuestionRegion {
            return buildRegion({
                width: 2000,
                height: 3000,
                imageUrl: svgUrl(2000, 3000),
                answers: fourEqualAnswers(800).map((a) => ({ ...a, height: 200, imageUrl: svgUrl(800, 200) })),
            });
        }

        function bindHost(width: number, height: number | null): HTMLElement {
            const host = fixture.nativeElement as HTMLElement;
            host.style.display = 'block';
            host.style.width = `${width}px`;
            if (height !== null) {
                host.style.height = `${height}px`;
                host.style.overflow = 'auto';
            }
            fixture.componentRef.setInput('enableHeightFit', true);
            return host;
        }

        function imageSizes(host: HTMLElement): string {
            return Array.from(host.querySelectorAll('img'))
                .map((img) => {
                    const { width, height } = img.getBoundingClientRect();
                    return `${Math.round(width)}x${Math.round(height)}`;
                })
                .join(',');
        }

        it('boundedHost_FitsQuestionAndChoicesBeforeImagesLoad', () => {
            const host = bindHost(1000, 800);
            fixture.componentRef.setInput('questionRegion', tallRegion());
            fixture.detectChanges();

            const root = host.querySelector('.qcv4-container')!.getBoundingClientRect();
            expect(root.height).toBeLessThanOrEqual(800);
            expect(component.plan()?.fits).toBe(true);
        });

        it('firstAndLaterRenders_ProduceSameSizes', async () => {
            const host = bindHost(1000, 600);
            const region = tallRegion();
            fixture.componentRef.setInput('questionRegion', region);
            fixture.detectChanges();
            const beforeLoad = imageSizes(host);

            await Promise.all(Array.from(host.querySelectorAll('img')).map((img) => img.decode()));
            component.updateVisualScale();
            fixture.detectChanges();

            expect(imageSizes(host)).toBe(beforeLoad);
        });

        it('hostWithoutHeightLimit_UsesFullWidthOnOneColumnStack', () => {
            const host = bindHost(358, null);
            fixture.componentRef.setInput('questionRegion', tallRegion());
            fixture.detectChanges();

            expect(component.plan()?.arrangement).toBe('top');
            expect(host.querySelector('.qcv4-question-image')!.getBoundingClientRect().width).toBe(358);
        });

        function withPassage(id: number, width: number, height: number): QuestionRegion {
            return {
                ...tallRegion(),
                passage: { id, width, height, imageUrl: svgUrl(width, height) },
            } as QuestionRegion;
        }

        it('longPassageOnWideHost_StaysBesideAndScrollsInsideAvailableHeight', () => {
            const host = bindHost(1100, 600);
            fixture.componentRef.setInput('questionRegion', withPassage(9001, 800, 3000));
            fixture.detectChanges();
            component.updateVisualScale();
            fixture.detectChanges();

            const passage = host.querySelector('.qcv4-passage')!.getBoundingClientRect();
            const question = host.querySelector('.qcv4-question-image')!.getBoundingClientRect();
            expect(passage.height).toBeLessThanOrEqual(600);
            expect(question.left).toBeGreaterThanOrEqual(passage.right);
        });

        it('widePassage_StaysAboveQuestion', () => {
            const host = bindHost(1100, 800);
            fixture.componentRef.setInput('questionRegion', withPassage(9002, 4000, 1000));
            fixture.detectChanges();
            component.updateVisualScale();
            fixture.detectChanges();

            const passage = host.querySelector('.qcv4-passage')!.getBoundingClientRect();
            const question = host.querySelector('.qcv4-question-image')!.getBoundingClientRect();
            expect(component.passageArrangement()).toBe('top');
            expect(question.top).toBeGreaterThanOrEqual(passage.bottom);
        });

        it('longPassageOnNarrowHost_OpensOnPassageThenOnQuestionForSameGroup', () => {
            const host = bindHost(358, null);
            fixture.componentRef.setInput('questionRegion', withPassage(9003, 800, 3000));
            fixture.detectChanges();
            component.updateVisualScale();
            fixture.detectChanges();

            expect(component.passageArrangement()).toBe('tabs');
            expect(component.activePane()).toBe('passage');
            expect(getComputedStyle(host.querySelector('.qcv4-container')!).display).toBe('none');

            fixture.componentRef.setInput('questionRegion', withPassage(9003, 800, 3000));
            fixture.detectChanges();

            expect(component.activePane()).toBe('question');
            expect(getComputedStyle(host.querySelector('.qcv4-passage')!).display).toBe('none');
        });

        it('passageScroll_IsRestoredForNextQuestionOfSameGroup', async () => {
            const host = bindHost(1100, 600);
            fixture.componentRef.setInput('questionRegion', withPassage(9004, 800, 3000));
            fixture.detectChanges();
            component.updateVisualScale();
            fixture.detectChanges();
            const scroller = host.querySelector('.qcv4-passage__scroller') as HTMLElement;
            scroller.scrollTop = 300;
            scroller.dispatchEvent(new Event('scroll'));
            scroller.scrollTop = 0;

            fixture.componentRef.setInput('questionRegion', withPassage(9004, 800, 3000));
            fixture.detectChanges();
            await Promise.resolve();

            expect(scroller.scrollTop).toBe(300);
        });

        it('zoomButton_OpensDialogWithLargerImageAndCloses', async () => {
            const host = bindHost(358, null);
            fixture.componentRef.setInput('questionRegion', tallRegion());
            fixture.detectChanges();
            await (host.querySelector('.qcv4-question-image') as HTMLImageElement).decode();

            (host.querySelector('.qcv4-main-image-box .qcv4-zoom-button') as HTMLButtonElement).click();
            fixture.detectChanges();

            const dialog = host.querySelector('dialog') as HTMLDialogElement;
            expect(dialog.open).toBe(true);
            const images = Array.from(dialog.querySelectorAll('img'));
            expect(images.length).toBe(5);
            expect(images[0].style.width).toBe('716px');

            component.closeZoom();
            expect(dialog.open).toBe(false);
        });

        it('questionsFromSamePage_ShareScaleWhenTheyHaveRoom', () => {
            bindHost(1100, 800);
            const shortQuestion = (width: number, height: number) =>
                buildRegion({
                    width,
                    height,
                    sourcePageWidth: 5000,
                    imageUrl: svgUrl(width, height),
                    answers: fourEqualAnswers(300).map((a) => ({ ...a, height: 60, imageUrl: svgUrl(300, 60) })),
                });

            fixture.componentRef.setInput('questionRegion', shortQuestion(2000, 500));
            fixture.detectChanges();
            component.updateVisualScale();
            const first = component.plan()!.scale;

            fixture.componentRef.setInput('questionRegion', shortQuestion(1500, 700));
            fixture.detectChanges();
            component.updateVisualScale();

            expect(component.plan()!.scale).toBe(first);
            expect(first).toBeCloseTo(22 / (5000 * 0.018), 5);
        });

        it('questionWithoutPageWidth_KeepsWidthBasedFloor', () => {
            bindHost(1000, 600);
            const region = tallRegion();
            fixture.componentRef.setInput('questionRegion', region);
            fixture.detectChanges();
            component.updateVisualScale();

            expect(component.questionImageWidth()).toBeGreaterThanOrEqual(380);
        });

        it('wholeChoice_ShowsFullImageWithLetterButtons', () => {
            const host = bindHost(1000, 800);
            const region = { ...tallRegion(), layoutChoice: 'whole', imageUrlV2: svgUrl(2000, 1000) } as QuestionRegion;
            fixture.componentRef.setInput('questionRegion', region);
            fixture.detectChanges();
            component.updateVisualScale();
            fixture.detectChanges();

            expect(component.wholeFigure()).toBe(true);
            expect((host.querySelector('.qcv4-question-image') as HTMLImageElement).src).toBe(region.imageUrl);
            expect(host.querySelectorAll('.qcv4-answer-image').length).toBe(0);
            expect(Array.from(host.querySelectorAll('.qcv4-answer-letter')).map((e) => e.textContent)).toEqual(['A', 'B', 'C', 'D']);
        });

        it('choicesInImage_ShowsFullImageWithOneRowOfLetters', () => {
            const host = bindHost(500, 800);
            const region = { ...tallRegion(), layoutChoice: 'side', imageUrlV2: svgUrl(2000, 1000) } as QuestionRegion;
            fixture.componentRef.setInput('questionRegion', region);
            fixture.componentRef.setInput('choicesInImage', true);
            fixture.detectChanges();
            component.updateVisualScale();
            fixture.detectChanges();

            expect(component.wholeFigure()).toBe(true);
            expect(component.letterBar()).toBe(true);
            expect(component.plan()?.arrangement).toBe('top');
            expect((host.querySelector('.qcv4-question-image') as HTMLImageElement).src).toBe(region.imageUrl);
            const grid = host.querySelector('.qcv4-answers-grid--letters') as HTMLElement;
            expect(grid).not.toBeNull();
            expect(getComputedStyle(grid).gridTemplateColumns.split(' ').length).toBe(4);
            expect(Array.from(host.querySelectorAll('.qcv4-answer-letter')).map((e) => e.textContent)).toEqual(['A', 'B', 'C', 'D']);
        });

        it('choicesWithoutImages_ShowOneRowOfLettersWithoutTheSetting', () => {
            const host = bindHost(500, 800);
            const base = tallRegion();
            const region = {
                ...base,
                layoutChoice: undefined,
                answers: (base.answers ?? []).map((answer) => ({ ...answer, imageUrl: '' })),
            } as QuestionRegion;
            fixture.componentRef.setInput('questionRegion', region);
            fixture.detectChanges();
            component.updateVisualScale();
            fixture.detectChanges();

            expect(component.wholeFigure()).toBe(true);
            expect(component.letterBar()).toBe(true);
            expect(component.plan()?.arrangement).toBe('top');
            expect(host.querySelector('.qcv4-answers-grid--letters')).not.toBeNull();
        });

        it('landscapePhone_StacksLettersBesideTheQuestion', () => {
            const host = bindHost(800, 330);
            fixture.componentRef.setInput('questionRegion', tallRegion());
            fixture.componentRef.setInput('choicesInImage', true);
            fixture.detectChanges();
            component.updateVisualScale();
            fixture.detectChanges();

            expect(component.letterColumn()).toBe(true);
            expect(component.plan()?.arrangement).toBe('side');
            expect(host.querySelector('.qcv4-container--letter-column .qcv4-answers-grid--letters')).not.toBeNull();
        });

        it('portraitPhone_KeepsTheLetterRowUnderTheQuestion', () => {
            bindHost(390, 600);
            fixture.componentRef.setInput('questionRegion', tallRegion());
            fixture.componentRef.setInput('choicesInImage', true);
            fixture.detectChanges();
            component.updateVisualScale();

            expect(component.letterColumn()).toBe(false);
            expect(component.plan()?.arrangement).toBe('top');
        });

        it('hideLetters_DropsTheLetterRowAndGivesTheQuestionTheSpace', () => {
            const host = bindHost(1000, 800);
            fixture.componentRef.setInput('questionRegion', tallRegion());
            fixture.componentRef.setInput('choicesInImage', true);
            fixture.detectChanges();
            component.updateVisualScale();
            const withLetters = component.plan()!.scale;

            fixture.componentRef.setInput('hideLetters', true);
            fixture.detectChanges();
            component.updateVisualScale();
            fixture.detectChanges();

            expect(component.lettersHidden()).toBe(true);
            expect(host.querySelector('.qcv4-answers-grid')).toBeNull();
            expect(host.querySelector('.qcv4-root--ink-wide')).not.toBeNull();
            expect(component.plan()!.scale).toBeGreaterThanOrEqual(withLetters);
        });

        it('hideLetters_KeepsChoiceImagesWhenTheQuestionHasThem', () => {
            const host = bindHost(1000, 800);
            fixture.componentRef.setInput('questionRegion', tallRegion());
            fixture.componentRef.setInput('hideLetters', true);
            fixture.detectChanges();
            component.updateVisualScale();
            fixture.detectChanges();

            expect(component.lettersHidden()).toBe(false);
            expect(host.querySelectorAll('.qcv4-answer-card').length).toBeGreaterThan(0);
        });

        it('choicesInImage_LetterSelectsTheChoice', () => {
            const host = bindHost(1000, 800);
            const region = tallRegion();
            fixture.componentRef.setInput('questionRegion', region);
            fixture.componentRef.setInput('choicesInImage', true);
            fixture.detectChanges();
            component.updateVisualScale();
            fixture.detectChanges();
            const picked: AnswerChoice[] = [];
            component.choiceSelected.subscribe((choice) => picked.push(choice));

            (host.querySelectorAll('.qcv4-answer-card')[2] as HTMLElement).click();

            expect(picked.map((choice) => choice.label)).toEqual(['C']);
        });

        it('choicesInImageOff_KeepsChoiceImages', () => {
            const host = bindHost(1000, 800);
            fixture.componentRef.setInput('questionRegion', tallRegion());
            fixture.componentRef.setInput('choicesInImage', false);
            fixture.detectChanges();
            component.updateVisualScale();
            fixture.detectChanges();

            expect(component.wholeFigure()).toBe(false);
            expect(host.querySelectorAll('.qcv4-answer-image').length).toBe(4);
        });

        it('choiceWithoutImage_FallsBackToWholeFigure', () => {
            bindHost(1000, 800);
            const region = tallRegion();
            region.answers[2] = { ...region.answers[2], imageUrl: '' };
            fixture.componentRef.setInput('questionRegion', region);
            fixture.detectChanges();
            component.updateVisualScale();

            expect(component.wholeFigure()).toBe(true);
        });

        it('sideChoice_IsHonoredOnWideHost', () => {
            bindHost(1000, 800);
            fixture.componentRef.setInput('questionRegion', { ...tallRegion(), layoutChoice: 'side' } as QuestionRegion);
            fixture.detectChanges();
            component.updateVisualScale();

            expect(component.plan()?.arrangement).toBe('side');
        });

        it('withoutHeightFit_IgnoresWholeChoice', () => {
            fixture.componentRef.setInput('questionRegion', { ...tallRegion(), layoutChoice: 'whole' } as QuestionRegion);
            fixture.detectChanges();

            expect(component.wholeFigure()).toBe(false);
            expect(fixture.nativeElement.querySelectorAll('.qcv4-answer-image').length).toBe(4);
        });

        it('withoutHeightFit_KeepsSourceBasedLayout', () => {
            component.questionRegion = tallRegion();
            fixture.detectChanges();

            expect(component.plan()).toBeNull();
            expect(component.containerClass()).toBe(`layout-${component.currentLayout()}`);
        });
    });

    describe('question image source (issue #365 S2)', () => {
        const signedV1 = '/img/exam-questions/questions/abc/question.jpg?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=v1sig';
        const signedV2 = '/img/exam-questions/questions/abc/question-v2.jpg?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=v2sig';

        function renderedSrc(): string | null {
            return fixture.debugElement.query(By.css('img.qcv4-question-image')).nativeElement.getAttribute('src');
        }

        it('questionRegion_WithServerSignedImageUrlV2_UsesV2UrlVerbatim', () => {
            component.questionRegion = buildRegion({ width: 586, height: 513, answers: [], imageUrl: signedV1, imageUrlV2: signedV2 });
            fixture.detectChanges();

            expect(component.questionImageSource()).toBe(signedV2);
            expect(renderedSrc()).toBe(signedV2);
        });

        it('questionRegion_WithoutImageUrlV2_FallsBackToSignedImageUrlUnchanged', () => {
            component.questionRegion = buildRegion({ width: 586, height: 513, answers: [], imageUrl: signedV1, imageUrlV2: null });
            fixture.detectChanges();

            // Eski regex query'li URL'yi yeniden yazmaya çalışmamalı: imza bozulmadan aynen kullanılır.
            expect(component.questionImageSource()).toBe(signedV1);
            expect(renderedSrc()).toBe(signedV1);
        });

        it('questionRegion_UnsignedQuestionJpgWithoutV2_DoesNotDeriveV2OnClient', () => {
            component.questionRegion = buildRegion({ width: 586, height: 513, answers: [], imageUrl: '/img/b/questions/x/question.jpg' });

            expect(component.questionImageSource()).toBe('/img/b/questions/x/question.jpg');
        });

        it('questionRegion_EmptyImageUrlAndNoV2_SourceIsNull', () => {
            component.questionRegion = buildRegion({ width: 586, height: 513, answers: [], imageUrl: '', imageUrlV2: undefined });

            expect(component.questionImageSource()).toBeNull();
        });
    });
});

// Issue #1175: görselin üstüne verilen katman (kalemle karalama) görselle aynı kutuyu kaplar.
@Component({
    standalone: true,
    imports: [QuestionCanvasViewComponentv5],
    template: `<app-question-canvas-view-v5 [questionRegion]="region" [enableHeightFit]="true">
        <div qcvImageOverlay class="probe" style="position:absolute;inset:0"></div>
    </app-question-canvas-view-v5>`,
})
class OverlayHostComponent {
    region!: QuestionRegion;
}

describe('QuestionCanvasViewComponentv5 image overlay (issue #1175)', () => {
    function svgUrl(width: number, height: number): string {
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#ccc"/></svg>`;
        return `data:image/svg+xml,${encodeURIComponent(svg)}`;
    }

    beforeEach(async () => {
        await TestBed.configureTestingModule({ imports: [OverlayHostComponent, translocoTestingModule()] }).compileComponents();
    });

    for (const containerWidth of [900, 360]) {
        it(`covers exactly the question image at ${containerWidth}px`, async () => {
            const fixture = TestBed.createComponent(OverlayHostComponent);
            const host = fixture.nativeElement as HTMLElement;
            host.style.display = 'block';
            host.style.width = `${containerWidth}px`;
            fixture.componentInstance.region = buildRegion({
                width: 600,
                height: 300,
                imageUrl: svgUrl(600, 300),
                answers: fourEqualAnswers(200).map((a) => ({ ...a, imageUrl: svgUrl(200, 40) })),
            });
            fixture.detectChanges();
            await Promise.all(Array.from(host.querySelectorAll('img')).map((img) => img.decode()));
            fixture.debugElement.query(By.directive(QuestionCanvasViewComponentv5)).componentInstance.updateVisualScale();
            fixture.detectChanges();

            const image = host.querySelector('.qcv4-question-image')!.getBoundingClientRect();
            const probe = host.querySelector('.probe')!.getBoundingClientRect();
            expect(image.width).toBeGreaterThan(0);
            expect(image.width).toBeLessThanOrEqual(containerWidth);
            for (const side of ['left', 'top', 'width', 'height'] as const) {
                expect(Math.abs(probe[side] - image[side])).toBeLessThanOrEqual(1);
            }
            fixture.destroy();
        });
    }
});
