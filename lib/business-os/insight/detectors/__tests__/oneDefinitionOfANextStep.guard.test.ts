/**
 * "A next step" means one thing in every detector that asks (SA RR-6), and
 * every detector whose definition changed says which version it counts by
 * (SA RR-2).
 *
 * `conv_no_next_step`, `crm_cold_leads` and `conv_pipeline_stuck` all ask
 * whether anything is going to happen with a person. If one wrote its own
 * booking or task read, the three cards could disagree about the same person,
 * which is the shape of every "the card says X, the CRM says Y" report.
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { stripComments } from '@/tests/helpers/source-scan';

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));
jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));
jest.mock('@/lib/business-os/bizql', () => ({ runBusinessQuery: jest.fn() }));

import { ConvNoNextStepDetector } from '../catalog/ConvNoNextStepDetector';
import { CrmColdLeadsDetector } from '../catalog/CrmColdLeadsDetector';
import { ConvPipelineStuckDetector } from '../catalog/ConvPipelineStuckDetector';
import { ConvFollowupOverdueDetector } from '../catalog/ConvFollowupOverdueDetector';
import { SalesStalledDetector } from '../catalog/SalesStalledDetector';
import { DETECTOR_DEFINITION_VERSIONS } from '../definitionVersions';

const CATALOG = join(__dirname, '..', 'catalog');
const code = (file: string) => stripComments(readFileSync(join(CATALOG, file), 'utf8'));

const NEXT_STEP_READERS = ['ConvNoNextStepDetector.ts', 'CrmColdLeadsDetector.ts', 'ConvPipelineStuckDetector.ts'];

describe('one definition of a next step', () => {
  it.each(NEXT_STEP_READERS)('%s asks the shared helper', file => {
    expect(code(file)).toMatch(/import \{ contactsWithANextStep \} from '\.\.\/nextStep';/);
    expect(code(file)).toMatch(/contactsWithANextStep\(/);
  });

  it.each(NEXT_STEP_READERS)('%s keeps no booking or open-task read of its own', file => {
    const src = code(file);
    expect(src).not.toMatch(/entity:\s*'bookings'/);
    expect(src).not.toMatch(/entity:\s*'tasks'/);
  });

  it('the helper is the bookings-not-cancelled-from-now and open-task rule', () => {
    const helper = stripComments(readFileSync(join(__dirname, '..', 'nextStep.ts'), 'utf8'));
    expect(helper).toMatch(/field: 'status', op: 'neq', value: 'cancelled'/);
    expect(helper).toMatch(/field: 'start_time', op: 'gte', value: now\.toISOString\(\)/);
    expect(helper).toMatch(/\$semantic: 'open'/);
  });
});

describe('every changed detector declares its definition version', () => {
  const detectors = [
    new ConvNoNextStepDetector({} as never),
    new CrmColdLeadsDetector({} as never),
    new ConvPipelineStuckDetector({} as never),
    new ConvFollowupOverdueDetector({} as never),
    new SalesStalledDetector({} as never),
  ];

  it.each(detectors.map(d => [d.definition.id, d]))('%s', (id, detector) => {
    expect(DETECTOR_DEFINITION_VERSIONS[id as string]).toBeGreaterThan(1);
    expect((detector as { definition: { definitionVersion?: number } }).definition.definitionVersion).toBe(
      DETECTOR_DEFINITION_VERSIONS[id as string]
    );
  });

  it('the map names no detector that does not declare it', () => {
    const declared = new Set(detectors.map(d => d.definition.id));
    for (const id of Object.keys(DETECTOR_DEFINITION_VERSIONS)) expect(declared.has(id)).toBe(true);
  });
});
