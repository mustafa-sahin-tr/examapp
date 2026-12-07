import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';

import { ConnectionBarComponent } from './connection-bar.component';
import { Reachability, ServerReachabilityService } from '../../../platform/server-reachability.service';
import { translocoTestingModule } from '../../testing/transloco-testing';

/** Issue #1404: the bar says which problem it is; hidden while online. */
describe('ConnectionBarComponent (issue #1404)', () => {
  const state = signal<Reachability>('online');
  const probe = vi.fn().mockResolvedValue('online');

  function render(onDownloads = false): HTMLElement {
    TestBed.configureTestingModule({
      imports: [ConnectionBarComponent, translocoTestingModule()],
      providers: [provideRouter([]), { provide: ServerReachabilityService, useValue: { state, probe } }],
    });
    const fixture = TestBed.createComponent(ConnectionBarComponent);
    fixture.componentRef.setInput('onDownloads', onDownloads);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('online_ShowsNothing', () => {
    state.set('online');
    expect(render().querySelector('[data-testid="connection-bar"]')).toBeNull();
  });

  it('serverDown_SaysTheServerCannotBeReached_WithTryAgain', async () => {
    state.set('serverDown');
    const el = render();
    expect(el.textContent).toContain("Hedef Okul'a şu an ulaşılamıyor");
    expect(el.querySelector('[data-testid="connection-bar-downloads"]')).not.toBeNull();
    (el.querySelector('[data-testid="connection-bar-retry"]') as HTMLButtonElement).click();
    expect(probe).toHaveBeenCalled();
  });

  it('noInternet_SaysSo_WithoutTryAgain_AndNoDownloadsLinkOnDownloads', () => {
    state.set('noInternet');
    const el = render(true);
    expect(el.textContent).toContain('İnternet bağlantın yok');
    expect(el.querySelector('[data-testid="connection-bar-retry"]')).toBeNull();
    expect(el.querySelector('[data-testid="connection-bar-downloads"]')).toBeNull();
  });
});
