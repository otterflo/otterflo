import { describe, expect, it } from 'vitest';
import { type PlanLeadRun, planLeadProblem, planPassHolds, planSpotOf, planWords, sessionsOnPlan } from '../plans.js';

const ALEX = '0b6b7a1e-0000-4000-8000-00000000a1e0';
const SAM = '0b6b7a1e-0000-4000-8000-0000000005a3';
const MAC = '6f1d2c3b-0000-4000-8000-0000000000ac';
const OTHER_MAC = '6f1d2c3b-0000-4000-8000-0000000000ad';
const MACHINE = '7a2e3d4c-0000-4000-8000-0000000000e1';
const LEAD = '9c3f4e5d-0000-4000-8000-00000000017d';

const onMac: PlanLeadRun = {
  startedBy: ALEX,
  status: 'running',
  parentRunId: null,
  routineId: null,
  sandbox: { kind: 'mac', runnerId: MAC, name: "Alex's MacBook Pro" },
  runnerId: MAC,
};
const onMachine: PlanLeadRun = { ...onMac, sandbox: { kind: 'machine', machineId: MACHINE }, runnerId: null };

describe("a plan helper's place", () => {
  it("is its lead's own Mac or cloud machine, and nowhere else", () => {
    expect(planSpotOf(onMac)).toEqual({ kind: 'mac', where: `mac:${MAC}`, id: MAC });
    expect(planSpotOf(onMachine)).toEqual({ kind: 'machine', where: 'machine', id: MACHINE });
    expect(planSpotOf({ sandbox: { kind: 'docker' }, runnerId: null })).toBeNull();
    expect(planSpotOf({ sandbox: { kind: 'runner', runnerId: MAC }, runnerId: MAC })).toBeNull();
    // A person's own server isn't a place plan helpers go in v1.
    expect(planSpotOf({ sandbox: { kind: 'server', runnerId: MAC }, runnerId: MAC })).toBeNull();
    expect(planSpotOf({ sandbox: null, runnerId: null })).toBeNull();
  });
});

describe('a lead that may lend its plan (checks 3 and 4)', () => {
  const spot = { kind: 'mac' as const, id: MAC };

  it("is its person's own start, still going, at that very place", () => {
    expect(planLeadProblem(onMac, ALEX, spot)).toBeNull();
    // Parked for its helpers, it still goes.
    expect(planLeadProblem({ ...onMac, status: 'waiting_helpers' }, ALEX, spot)).toBeNull();
    expect(planLeadProblem(onMachine, ALEX, { kind: 'machine', id: MACHINE })).toBeNull();
  });

  it("never a routine's, a teammate's, an agent's start or one that ended", () => {
    expect(planLeadProblem({ ...onMac, routineId: LEAD }, ALEX, spot)).toBe("Routines never run on anyone's own plan.");
    expect(planLeadProblem(onMac, SAM, spot)).toBe('Only the person a run acts for can lend it their plan.');
    expect(planLeadProblem({ ...onMac, parentRunId: LEAD }, ALEX, spot)).toMatch(/^This run was started by an agent/);
    expect(planLeadProblem({ ...onMac, status: 'finished' }, ALEX, spot)).toBe('This run has ended.');
  });

  it('never another place of theirs', () => {
    expect(planLeadProblem(onMac, ALEX, { kind: 'mac', id: OTHER_MAC })).toBe("A helper on a person's plan runs only where its lead runs.");
    expect(planLeadProblem(onMac, ALEX, { kind: 'machine', id: MACHINE })).toBe("A helper on a person's plan runs only where its lead runs.");
  });
});

describe("the place's check 2 for a plan helper", () => {
  const pass = { leadRunId: LEAD, answeredBy: ALEX };
  const leadsToken = { userId: ALEX, run: { id: LEAD } };
  const spot = { kind: 'mac' as const, id: MAC };

  it('lets a start through that names its lead, made with its token, from the card its person answered', () => {
    expect(planPassHolds(pass, leadsToken, onMac, spot)).toBe(true);
  });

  it('refuses anything else', () => {
    expect(planPassHolds(null, leadsToken, onMac, spot)).toBe(false);
    expect(planPassHolds({ ...pass, answeredBy: SAM }, leadsToken, onMac, spot)).toBe(false);
    expect(planPassHolds(pass, { userId: ALEX, run: { id: MACHINE } }, onMac, spot)).toBe(false);
    expect(planPassHolds(pass, { userId: ALEX, run: null }, onMac, spot)).toBe(false);
    expect(planPassHolds(pass, leadsToken, null, spot)).toBe(false);
    expect(planPassHolds(pass, leadsToken, { ...onMac, status: 'stopped' }, spot)).toBe(false);
    expect(planPassHolds(pass, leadsToken, onMac, { kind: 'mac', id: OTHER_MAC })).toBe(false);
  });
});

describe("what the card's warning is worded from (the estimate's plan)", () => {
  it('counts the sessions on one plan: the lead and each plan helper (check 7 holds at the place)', () => {
    expect(sessionsOnPlan(1)).toBe(2);
    expect(sessionsOnPlan(3)).toBe(4);
  });

  it('names the plan as clients put it after "your"', () => {
    expect(planWords('Your Claude plan')).toBe('Claude plan');
    expect(planWords('Your OpenAI API key')).toBe('OpenAI API key');
    expect(planWords(null)).toBe('own plan');
  });
});
