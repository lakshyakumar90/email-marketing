#!/bin/sh
set -eu
cd "$(dirname "$0")"
docker compose exec -T postgres psql -U mailforge -Atc 'select count(*) from deployment_history' | grep -Eq '^[0-9]+$'
docker compose exec -T redis redis-cli ping | grep -qx PONG
docker compose exec -T api node -e "Promise.all(['http://api:4000/api/v1/health','http://tracking:4001/health'].map(async url=>{if(!(await fetch(url,{signal:AbortSignal.timeout(5000)})).ok)process.exit(1)}))"
docker compose exec -T worker node -e "
const {Queue}=require('bullmq');
(async()=>{
 for(const name of Object.values(require('@mailforge/shared').QUEUE_NAMES)){
  const q=new Queue(name,{connection:{url:process.env.REDIS_URL}});
  console.log(name,await q.getJobCounts('waiting','active','failed','delayed'));
  await q.close();
 }
})()"
df -P . | awk 'NR==2 {print; if ($5+0>=85) exit 1}'
free -m
uptime
docker compose stats --no-stream
