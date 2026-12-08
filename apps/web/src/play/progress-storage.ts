import { parsePlayCheckpoint } from './play-checkpoint.ts';
import type { PlayCheckpoint } from './play-checkpoint.ts';
import type { CampaignSpec } from '../../../../packages/runtime/src/campaign/spec.ts';
import type { PlayableStageSpec } from '../../../../packages/runtime/src/stage/spec.ts';

export type SaveScope={kind:'preview';owner:string}|{kind:'public';owner:string|'anonymous'};
export type SaveNotice='none'|'saved'|'resumed'|'damaged'|'unavailable';
const format='starport.checkpoint/1';
const maxBytes=4096;
const publicIdentity=/^[A-Za-z0-9_-]{1,80}$/u;
const digest=/^[a-f0-9]{64}$/u;

type StoragePort=Pick<Storage,'getItem'|'setItem'|'removeItem'>;
export function checkpointKey(identity:{gameId:string;versionId:string;manifestDigest:string},scope:SaveScope) {
  const {gameId,versionId,manifestDigest}=identity;
  if(!publicIdentity.test(gameId)||!publicIdentity.test(versionId)||!publicIdentity.test(scope.owner)||!digest.test(manifestDigest))return null;
  return [format,scope.kind,scope.owner,gameId,versionId,manifestDigest].join(':');
}
export function readCheckpoint(storage:StoragePort,key:string,spec:PlayableStageSpec|CampaignSpec)
  :{notice:SaveNotice;checkpoint:PlayCheckpoint|null} {
  let raw:string|null;
  try{raw=storage.getItem(key);}catch{return {notice:'unavailable',checkpoint:null};}
  if(raw===null)return {notice:'none',checkpoint:null};
  if(raw.length<=maxBytes)try{
    const envelope:unknown=JSON.parse(raw);
    if(envelope&&typeof envelope==='object'&&'format' in envelope&&envelope.format===format&&'state' in envelope&&Object.keys(envelope).length===2){
      const checkpoint=parsePlayCheckpoint(envelope.state,spec);
      if(checkpoint)return {notice:'resumed',checkpoint};
    }
  }catch{/* Invalid local data never blocks a verified game. */}
  return {notice:'damaged',checkpoint:null};
}
export function writeCheckpoint(storage:StoragePort,key:string,checkpoint:PlayCheckpoint){
  try{const raw=JSON.stringify({format,state:checkpoint});if(raw.length>maxBytes)return false;storage.setItem(key,raw);return true;}catch{return false;}
}
export function deleteCheckpoint(storage:StoragePort,key:string){
  try{storage.removeItem(key);return true;}catch{return false;}
}
