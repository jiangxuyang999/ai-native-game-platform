import { directArt } from '../art-director.ts';
import type { GamePreferences } from '@starport/contracts';
import { GenerationError } from '../model.ts';
import type { AssetSlot } from '../model.ts';
import { qualityGate } from '../quality-gate.ts';
import type { QualityRuntime } from '../quality-gate.ts';
import { buildCampaign, campaignPlanSummary, planCampaign, repairCampaign, reviewCampaign } from './production.ts';
import type { CampaignIssue, CampaignPlan } from './production.ts';
import type { CampaignSpec } from '../../../../../packages/runtime/src/campaign/spec.ts';

type CampaignWorkers={
  plan(prompt:string,prefs:GamePreferences,imageRef:boolean): CampaignPlan|Promise<CampaignPlan>;
  build(plan:CampaignPlan):CampaignSpec|Promise<CampaignSpec>;
  repair(candidate:CampaignSpec,issue:CampaignIssue):CampaignSpec|undefined|Promise<CampaignSpec|undefined>;
};
const demoWorkers:CampaignWorkers={plan:planCampaign,build:buildCampaign,repair:repairCampaign};
const artifactSummary=(spec:CampaignSpec)=>({family:spec.family,chapters:spec.chapters.length,
  forks:spec.chapters.filter(ch=>ch.fork).length,endings:spec.endings.length,provider:'bounded-demo'});

// A fixed workflow, not an agent-driven tool loop. The outer worker supplies the
// lease-fenced event writer and bounded node runner. It alone may store a draft.
export async function produceCampaign(input:{prompt:string;prefs:GamePreferences;assetSlots:readonly AssetSlot[]},
    runtime:QualityRuntime, workers=demoWorkers):Promise<CampaignSpec>{
  const {execute}=runtime;
  const plan=await execute({stage:'plan',role:'planner',outcome:'started',summary:'确定完整战役的玩法、章节和不可改条件。',
    input:{mode:'demo',promptChars:[...input.prompt].length,assetSlots:input.assetSlots,length:'campaign'}},
    async()=>workers.plan(input.prompt,input.prefs,input.assetSlots.includes('player')),campaignPlanSummary);
  const kit=await directArt({family:plan.family,full:true,player:plan.imageRef,style:plan.style,seed:plan.seed},runtime);
  const candidate=await execute({stage:'build',role:'builder',outcome:'started',summary:'按照创作单组合各章和终局。',input:{...campaignPlanSummary(plan),kitLabel:kit.summary.kitLabel!}},
    async()=>workers.build(plan),artifactSummary);
  return qualityGate<CampaignSpec,CampaignIssue>(candidate,runtime,{
    review:(spec,signal)=>reviewCampaign(spec,plan,signal),
    canRepair:(spec,issue)=>issue.code==='unreached'&&issue.part!==undefined&&spec.family==='defense',
    repair:workers.repair,candidateSummary:artifactSummary,
    issueSummary:issue=>({code:issue.code,...(issue.part===undefined?{}:{chapter:issue.part+1})}),
    messages:{start:'逐章运行玩家规则，并覆盖进入该章前的所有选择。',passed:'全篇、所有选择组合和素材槽均已通过规则试跑。',
      failed:'战役候选未通过完整性或逐分支试跑。',repair:'只补足该章可用资源；保留用户条件。'},
    failure:()=>new GenerationError('CAMPAIGN_REVIEW'),
  });
}
