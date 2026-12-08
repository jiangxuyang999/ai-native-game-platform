import type { GamePreferences } from '@starport/contracts';
import { GenerationError } from '../model.ts';
import type { AssetSlot } from '../model.ts';
import type { WorkerEvent } from '../repository.ts';
import { buildCampaign, campaignPlanSummary, planCampaign, repairCampaign, reviewCampaign } from './production.ts';
import type { CampaignIssue, CampaignPlan } from './production.ts';
import type { CampaignSpec } from '../../../../../packages/runtime/src/campaign/spec.ts';

type Summarize<T>=(value:T)=>NonNullable<WorkerEvent['output']>;
type ExecuteNode = <T>(event:WorkerEvent, run:()=>Promise<T>, summarize:Summarize<T>)=>Promise<T>;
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
    runtime:{execute:ExecuteNode;record(event:WorkerEvent):Promise<void>;signal?:AbortSignal}, workers=demoWorkers):Promise<CampaignSpec>{
  const {execute,record,signal}=runtime;
  const plan=await execute({stage:'plan',role:'planner',outcome:'started',summary:'确定完整战役的玩法、章节和不可改条件。',
    input:{mode:'demo',promptChars:[...input.prompt].length,assetSlots:input.assetSlots,length:'campaign'}},
    async()=>workers.plan(input.prompt,input.prefs,input.assetSlots.includes('player')),campaignPlanSummary);
  let candidate=await execute({stage:'build',role:'builder',outcome:'started',summary:'按照创作单组合各章和终局。',input:campaignPlanSummary(plan)},
    async()=>workers.build(plan),artifactSummary);
  const review=async()=>{
    await record({stage:'validate',role:'reviewer',outcome:'started',summary:'逐章运行玩家规则，并覆盖进入该章前的所有选择。'});
    const start=performance.now(),result=reviewCampaign(candidate,plan,signal);
    await record({stage:'validate',role:'reviewer',outcome:'issue' in result?'error':'ok',
      summary:'issue' in result?'战役候选未通过完整性或逐分支试跑。':'全篇、所有选择组合和素材槽均已通过规则试跑。',
      output:'issue' in result?{code:result.issue.code,...(result.issue.part===undefined?{}:{chapter:result.issue.part+1})}:result.proof,
      elapsedMs:Math.max(0,Math.round(performance.now()-start))});
    return result;
  };
  let result=await review();
  if('issue' in result){
    const issue=result.issue;
    if(issue.code!=='unreached'||issue.part===undefined||candidate.family!=='defense')throw new GenerationError('CAMPAIGN_REVIEW');
    candidate=await execute({stage:'repair',role:'builder',outcome:'started',summary:'只补足该章可用资源；保留用户条件。',
      input:{code:issue.code,chapter:issue.part+1}},async()=>{
      const fixed=await workers.repair(candidate,issue);
      if(!fixed)throw new GenerationError('CAMPAIGN_REVIEW');
      return fixed;
    },artifactSummary);
    result=await review();
    if('issue' in result)throw new GenerationError('CAMPAIGN_REVIEW');
  }
  return result.spec;
}
