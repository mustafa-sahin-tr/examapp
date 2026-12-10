import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import {
  CreateQuestionReport,
  QuestionReportCreated,
  QuestionReportListStatus,
  QuestionReportPage,
  QuestionLayout,
  ReviewQuestionReport,
  SaveQuestionLayout,
} from '../models/question-report';

/** Issue #781: öğrencinin soru bildirimi ve soru sahibinin listesi. */
@Injectable({ providedIn: 'root' })
export class QuestionReportService {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = '/api/exam/questions';

  create(questionId: number, report: CreateQuestionReport): Observable<QuestionReportCreated> {
    return this.http.post<QuestionReportCreated>(`${this.apiUrl}/${questionId}/report`, report);
  }

  list(status: QuestionReportListStatus, page: number, pageSize: number): Observable<QuestionReportPage> {
    const params = new HttpParams().set('status', status).set('page', page).set('pageSize', pageSize);
    return this.http.get<QuestionReportPage>(`${this.apiUrl}/reports`, { params });
  }

  /** #865: sonucu kaydeder; sorunun bekleyen tüm bildirimleri kapanır. */
  markReviewed(id: number, review: ReviewQuestionReport): Observable<void> {
    return this.http.put<void>(`${this.apiUrl}/reports/${id}/reviewed`, review);
  }

  /** #1425: kitap sorusunun sayfadaki düzeni. */
  layout(questionId: number): Observable<QuestionLayout> {
    return this.http.get<QuestionLayout>(`${this.apiUrl}/${questionId}/layout`);
  }

  /** #1425: kutuları kaydeder; görseller kitap sayfasından yeniden kesilir. */
  saveLayout(questionId: number, layout: SaveQuestionLayout): Observable<void> {
    return this.http.put<void>(`${this.apiUrl}/${questionId}/layout`, layout);
  }

  /** #1425: kitap sayfası görseli (WebP blob). */
  pageImage(bookId: number, filePage: number): Observable<Blob> {
    return this.http.get(`/api/exam/labeling/books/${bookId}/pages/${filePage}/image`, { responseType: 'blob' });
  }
}
