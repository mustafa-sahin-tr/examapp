import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';

import { AdminClassificationTopicCount } from '../../../models/admin-dashboard.model';
import { AdminService } from '../../../services/admin.service';
import { translocoTestingModule } from '../../../shared/testing/transloco-testing';
import adminTr from '../../../../../public/i18n/admin/tr.json';
import { AdminClassificationTopicsComponent } from './admin-classification-topics.component';

const row = (gradeId: number, subjectId: number, subjectName: string, topicId: number, topicName: string, count: number): AdminClassificationTopicCount => ({
  gradeId,
  gradeName: `${gradeId}. Sınıf`,
  subjectId,
  subjectName,
  topicId,
  topicName,
  count,
});

const ROWS = [
  row(5, 1, 'Matematik', 10, 'Kesirler', 3),
  row(5, 1, 'Matematik', 11, 'Açılar', 7),
  row(5, 2, 'Fen', 20, 'Işık', 4),
  row(6, 1, 'Matematik', 30, 'Oran', 2),
];

describe('AdminClassificationTopicsComponent', () => {
  let fixture: ComponentFixture<AdminClassificationTopicsComponent>;
  let component: AdminClassificationTopicsComponent;
  const getClassificationByTopic = vi.fn();

  beforeEach(() => {
    getClassificationByTopic.mockReset().mockReturnValue(of(ROWS));
    TestBed.configureTestingModule({
      imports: [AdminClassificationTopicsComponent, translocoTestingModule({ langs: { 'admin/tr': adminTr } })],
      providers: [provideNoopAnimations(), provideRouter([]), { provide: AdminService, useValue: { getClassificationByTopic } }],
    });
    fixture = TestBed.createComponent(AdminClassificationTopicsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('groupsByGradeAndSubject_TopicsSortedByCountDescending', () => {
    const groups = component.groups();
    expect(groups.map((g) => g.key)).toEqual(['5-2', '5-1', '6-1']);
    const math5 = groups.find((g) => g.key === '5-1')!;
    expect(math5.total).toBe(10);
    expect(math5.topics.map((t) => t.topicName)).toEqual(['Açılar', 'Kesirler']);
    expect(component.total()).toBe(16);
  });

  it('filters_GradeSubjectAndSearch_NarrowGroupsAndTotal', () => {
    component.gradeId.set(5);
    expect(component.groups().map((g) => g.key)).toEqual(['5-2', '5-1']);
    component.subjectId.set(1);
    expect(component.filteredTotal()).toBe(10);
    component.search.set('kes');
    expect(component.groups()[0].topics.map((t) => t.topicId)).toEqual([10]);
    component.clearFilters();
    expect(component.filtered()).toBe(false);
    expect(component.filteredTotal()).toBe(16);
  });

  it('bankQuery_TopicLink_OpensQuestionBankFilteredToTopic', () => {
    expect(component.bankQuery(5, 1, 10)).toEqual({ scope: 'all', status: 'classified', gradeId: 5, subjectId: 1, topicId: 10 });
    expect(component.bankQuery(5, 1)).toEqual({ scope: 'all', status: 'classified', gradeId: 5, subjectId: 1 });
  });

  it('loadError_ShowsErrorState', () => {
    getClassificationByTopic.mockReturnValue(throwError(() => new Error('x')));
    component.load();
    fixture.detectChanges();
    expect(component.error()).toBe(true);
    expect(fixture.nativeElement.querySelector('[data-testid="topics-error"]')).not.toBeNull();
  });
});
