/**
 * The advisor offers no send where a chaser or an agent owns the job (J-R6).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * "Advisor is trends, not chasers." Where the one resolver says a chaser or an
 * agent handles the job a card's process would do, "Handle it for me" would be
 * a second sender: a nudge on top of the rebook agent, a booking reminder on
 * top of the meeting reminder. So the card withdraws that button and names who
 * handles it. What this pins:
 *
 *   · the answer comes from the resolver (the `handlers` prop), not the card
 *   · only a chaser or an agent withdraws the send; unknown or owner does not
 *   · the agent INSTALL offer is not a send and is untouched (S2-D11)
 *   · the line naming the handler exists in en, he and es, with no em dash
 *   · no detector was deleted ("never delete insight detectors")
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';

const read = (file: string) => readFileSync(join(process.cwd(), file), 'utf8');
const strip = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const CARD = strip(read('components/business-os/insight/InsightAdvisorCard.tsx'));

describe('the card reads the resolver for its job', () => {
  it('takes the answer from the handlers prop, by the job its process does', () => {
    expect(CARD).toMatch(/handlers\?: JobHandlers;/);
    expect(CARD).toMatch(/const jobHandler = insightJob \? handlers\?\.\[insightJob\] : undefined;/);
  });

  it('only a chaser or an agent counts as an owner of the job', () => {
    expect(CARD).toMatch(
      /jobHandler && \(jobHandler\.handler === 'chaser' \|\| jobHandler\.handler === 'agent'\)\s*\?\s*jobHandler\s*:\s*null/
    );
  });

  it('the send is withdrawn only where no agent is being offered', () => {
    expect(CARD).toMatch(/const runWouldSendWhatIsOwned = !offeredAgent && automaticOwner !== null;/);
    expect(CARD).toMatch(
      /const canRun =\s*!isResolved && !runWouldChaseAnInvoice && !runWouldSendWhatIsOwned &&/
    );
  });

  it('and the install offer still opens where an agent is offered', () => {
    expect(CARD).toMatch(/\? \(\) => setCardState\('automate_offer'\)/);
  });

  it('names who handles it, from the resolver sender, in the owner language', () => {
    expect(CARD).toMatch(/const nameKey = senderLabelKey\(automaticOwner\.sender\);/);
    expect(CARD).toMatch(/`jobs\.handledBy\.\$\{automaticOwner\.handler\}`/);
    expect(CARD).toMatch(/\{!isResolved && !wasHandled && ownedByLine && \(/);
  });
});

describe('installed is not handling where the resolver says otherwise (SA CR4-1, S2-D10)', () => {
  it('an installed agent the resolver does not name as able to act is idle', () => {
    expect(CARD).toMatch(/resolverAnswer\?\.readState === 'ok'/);
    expect(CARD).toMatch(/offeredAgent\.jobId === insightJob/);
    expect(CARD).toMatch(/resolverAnswer\.automatic\.agent !== offeredAgent\.id/);
  });

  it('it reads as blocked where its chaser is off, keeping the gates term as it was', () => {
    expect(CARD).toMatch(
      /const sendingBlocked = Boolean\(\s*agentAlreadyWorking && coveringOperational\?\.pairedAgentRelation === 'gates' && !chaserOn\s*\) \|\| \(agentIdleByResolver && Boolean\(coveringOperational\) && !chaserOn\);/
    );
  });

  it('and is left out of "being handled" and of the badge name', () => {
    expect(CARD).toMatch(/\(agentAlreadyWorking && !agentIdleByResolver\) \|\| handedOffAgents\.length > 0/);
    expect(CARD).toMatch(/agentAlreadyWorking && offeredAgent && !agentIdleByResolver/);
    expect(CARD).toMatch(/const agents = handedOffAgents;/);
  });
});

describe('the copy', () => {
  const KEYS = ['jobs.handledBy.chaser', 'jobs.handledBy.agent', 'jobs.handledBy.owner'];

  for (const lang of ['en', 'he', 'es']) {
    it(`${lang}: every key, each with no em dash`, () => {
      const dict = read(`lib/business-os/translations/${lang}.ts`);
      for (const key of KEYS) {
        const line = dict.split('\n').find(l => l.includes(`'${key}':`));
        expect(`${lang}:${key}:${Boolean(line)}`).toBe(`${lang}:${key}:true`);
        expect(line).not.toContain('—');
      }
      for (const key of ['jobs.handledBy.chaser', 'jobs.handledBy.agent']) {
        const line = dict.split('\n').find(l => l.includes(`'${key}':`));
        expect(line).toContain('{name}');
      }
    });
  }
});

describe('no detector was deleted', () => {
  it('the engine still constructs all fifty', () => {
    const engine = read('lib/business-os/insight/detectors/DetectorEngine.ts');
    expect(engine.match(/new [A-Za-z]+Detector\(/g)).toHaveLength(50);
  });
});
