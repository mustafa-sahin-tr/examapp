import { TestBed } from '@angular/core/testing';
import { REPROBE_MS, SERVER_REACHABILITY_ENABLED, ServerReachabilityService, isUnreachableStatus } from './server-reachability.service';

/** Issue #1404: "offline" = the server cannot be reached; no internet and server down are told apart. */
describe('ServerReachabilityService (issue #1404)', () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  function create(enabled = true): ServerReachabilityService {
    TestBed.configureTestingModule({ providers: [{ provide: SERVER_REACHABILITY_ENABLED, useValue: enabled }] });
    return TestBed.inject(ServerReachabilityService);
  }

  beforeEach(() => {
    fetchSpy = vi.spyOn(window, 'fetch');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('unreachableStatuses_AreNoAnswerOrEdgeErrors', () => {
    for (const status of [0, 502, 503, 504, 521, 530]) expect(isUnreachableStatus(status)).toBe(true);
    for (const status of [200, 204, 401, 404, 409, 500]) expect(isUnreachableStatus(status)).toBe(false);
  });

  it('probe_ServerAnswers_Online', async () => {
    fetchSpy.mockResolvedValue(new Response(null, { status: 204 }));
    const service = create();
    expect(await service.probe()).toBe('online');
    expect(service.offline()).toBe(false);
  });

  it('probe_NetworkOnButNoAnswer_ServerDown', async () => {
    fetchSpy.mockRejectedValue(new TypeError('Failed to fetch'));
    const service = create();
    expect(await service.probe()).toBe('serverDown');
    expect(service.offline()).toBe(true);
  });

  it('probe_EdgeError_ServerDown', async () => {
    fetchSpy.mockResolvedValue(new Response(null, { status: 530 }));
    expect(await create().probe()).toBe('serverDown');
  });

  it('probe_DeviceOffline_NoInternet_WithoutAsking', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const service = create();
    expect(await service.probe()).toBe('noInternet');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('failedCalls_MarkServerDown_AndBackOnlineRunsListeners', () => {
    const service = create();
    const listener = vi.fn();
    service.onBackOnline(listener);
    service.reportFailure(404);
    expect(service.state()).toBe('online');
    service.reportFailure(0);
    expect(service.state()).toBe('serverDown');
    service.reportSuccess();
    expect(service.state()).toBe('online');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('whileDown_AsksAgainAfterTheInterval', async () => {
    vi.useFakeTimers();
    fetchSpy.mockResolvedValue(new Response(null, { status: 204 }));
    const service = create();
    service.reportFailure(503);
    await vi.advanceTimersByTimeAsync(REPROBE_MS);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(service.state()).toBe('online');
  });

  it('web_AlwaysOnline_NeverAsks', async () => {
    const service = create(false);
    service.reportFailure(0);
    expect(await service.probe()).toBe('online');
    expect(service.state()).toBe('online');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
