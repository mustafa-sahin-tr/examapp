import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';

import { AdminClassificationTopicCount } from '../../../models/admin-dashboard.model';
import { AdminService } from '../../../services/admin.service';
import { PageHeaderComponent } from '../../../shared/components/page-header/page-header.component';

/** Sınıf + ders grubu; konular çoktan aza. */
export interface ClassificationTopicGroup {
  key: string;
  gradeId: number;
  gradeName: string;
  subjectId: number;
  subjectName: string;
  total: number;
  topics: AdminClassificationTopicCount[];
}

/** Metin aramasında Türkçe büyük/küçük harf farkı yok sayılır. */
function fold(value: string): string {
  return value.toLocaleLowerCase('tr-TR');
}

/**
 * Admin panosundaki "Sınıflandırılmış" sayısının kırılımı: sınıf + ders grupları, içinde konu başına soru sayısı. Her sayı soru
 * bankasını o sınıf / ders / konuya süzülmüş açar.
 */
@Component({
  selector: 'app-admin-classification-topics',
  standalone: true,
  imports: [
    DecimalPipe,
    FormsModule,
    RouterLink,
    MatButtonModule,
    MatExpansionModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    PageHeaderComponent,
    TranslocoDirective,
  ],
  providers: [provideTranslocoScope('admin')],
  templateUrl: './admin-classification-topics.component.html',
  styleUrl: './admin-classification-topics.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AdminClassificationTopicsComponent implements OnInit {
  private readonly admin = inject(AdminService);

  readonly rows = signal<AdminClassificationTopicCount[] | null>(null);
  readonly loading = signal(true);
  readonly error = signal(false);

  readonly gradeId = signal<number | null>(null);
  readonly subjectId = signal<number | null>(null);
  readonly search = signal('');

  readonly total = computed(() => (this.rows() ?? []).reduce((sum, r) => sum + r.count, 0));

  /** Süzgeç seçenekleri: veride geçen sınıflar (id sırasıyla) ve dersler (ada göre). */
  readonly grades = computed(() => uniqueBy(this.rows() ?? [], (r) => r.gradeId, (r) => r.gradeName).sort((a, b) => a.id - b.id));
  readonly subjects = computed(() =>
    uniqueBy(this.rows() ?? [], (r) => r.subjectId, (r) => r.subjectName).sort((a, b) => a.name.localeCompare(b.name, 'tr')),
  );

  readonly groups = computed<ClassificationTopicGroup[]>(() => {
    const gradeId = this.gradeId();
    const subjectId = this.subjectId();
    const term = fold(this.search().trim());
    const map = new Map<string, ClassificationTopicGroup>();
    for (const row of this.rows() ?? []) {
      if (gradeId !== null && row.gradeId !== gradeId) continue;
      if (subjectId !== null && row.subjectId !== subjectId) continue;
      if (term && !fold(row.topicName).includes(term)) continue;
      const key = `${row.gradeId}-${row.subjectId}`;
      let group = map.get(key);
      if (!group) {
        group = { key, gradeId: row.gradeId, gradeName: row.gradeName, subjectId: row.subjectId, subjectName: row.subjectName, total: 0, topics: [] };
        map.set(key, group);
      }
      group.total += row.count;
      group.topics.push(row);
    }
    const groups = [...map.values()];
    for (const g of groups) g.topics.sort((a, b) => b.count - a.count || a.topicName.localeCompare(b.topicName, 'tr'));
    return groups.sort((a, b) => a.gradeId - b.gradeId || a.subjectName.localeCompare(b.subjectName, 'tr'));
  });

  readonly filteredTotal = computed(() => this.groups().reduce((sum, g) => sum + g.total, 0));
  readonly filtered = computed(() => this.gradeId() !== null || this.subjectId() !== null || this.search().trim() !== '');

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(false);
    this.admin.getClassificationByTopic().subscribe({
      next: (rows) => {
        this.rows.set(rows);
        this.loading.set(false);
      },
      error: () => {
        this.error.set(true);
        this.loading.set(false);
      },
    });
  }

  clearFilters(): void {
    this.gradeId.set(null);
    this.subjectId.set(null);
    this.search.set('');
  }

  /** Grubun en büyük konusuna göre çubuk genişliği (0..100). */
  barWidth(group: ClassificationTopicGroup, count: number): number {
    const max = group.topics[0]?.count ?? 0;
    return max === 0 ? 0 : (count / max) * 100;
  }

  bankQuery(gradeId: number, subjectId: number, topicId?: number): Record<string, string | number> {
    const query: Record<string, string | number> = { scope: 'all', status: 'classified', gradeId, subjectId };
    if (topicId !== undefined) query['topicId'] = topicId;
    return query;
  }
}

function uniqueBy<T>(items: T[], id: (item: T) => number, name: (item: T) => string): { id: number; name: string }[] {
  const map = new Map<number, string>();
  for (const item of items) if (!map.has(id(item))) map.set(id(item), name(item));
  return [...map].map(([key, value]) => ({ id: key, name: value }));
}
