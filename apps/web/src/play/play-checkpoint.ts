import { parseCheckpoint } from '../../../../packages/runtime/src/stage/checkpoint.ts';
import type { StageCheckpoint } from '../../../../packages/runtime/src/stage/checkpoint.ts';
import { isStage } from '../../../../packages/runtime/src/stage/spec.ts';
import type { PlaySpec, PlayableStageSpec } from '../../../../packages/runtime/src/stage/spec.ts';
import { isCampaign } from '../../../../packages/runtime/src/campaign/spec.ts';
import type { CampaignSpec } from '../../../../packages/runtime/src/campaign/spec.ts';
import { parseCampaignCheckpoint } from '../../../../packages/runtime/src/campaign/journey.ts';
import type { CampaignCheckpoint } from '../../../../packages/runtime/src/campaign/journey.ts';

export type PlayCheckpoint=StageCheckpoint|CampaignCheckpoint;
export function supportsCheckpoint(spec:PlaySpec):spec is CampaignSpec|PlayableStageSpec {return isCampaign(spec)||isStage(spec);}
export function parsePlayCheckpoint(raw:unknown,spec:PlaySpec):PlayCheckpoint|undefined {
  return isCampaign(spec)?parseCampaignCheckpoint(raw,spec):isStage(spec)?parseCheckpoint(raw,spec):undefined;
}
