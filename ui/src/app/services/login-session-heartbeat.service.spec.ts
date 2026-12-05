import { solvingInstanceIdOf } from './login-session-heartbeat.service';

/** Issue #1372: only online solve pages are reported as "solving". */
describe('solvingInstanceIdOf (issue #1372)', () => {
    it('readsTheTestSessionOfSolvePages', () => {
        expect(solvingInstanceIdOf('/testsolve/42')).toBe(42);
        expect(solvingInstanceIdOf('/activity/7?item=2')).toBe(7);
    });

    it('ignoresOtherAndOfflinePages', () => {
        expect(solvingInstanceIdOf('/offline/42')).toBeNull();
        expect(solvingInstanceIdOf('/offline-activity/7')).toBeNull();
        expect(solvingInstanceIdOf('/test/42')).toBeNull();
        expect(solvingInstanceIdOf('/testsolve/abc')).toBeNull();
    });
});
