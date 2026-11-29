import { afterAll, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { config } from '@darbar/core';
import { api, project, req, task, teardown } from './test-harness';

afterAll(teardown);

test('local review subscription route creates and removes a private PR link', async () => {
  const path = '/github-review-subscriptions';
  for (const method of ['POST','DELETE']) {
    expect((await api.request(path,{method,headers:{'x-forwarded-host':'public.example'}})).status).toBe(403);
    expect((await req(method,path,{taskRef:{},url:5})).status).toBe(400);
  }
  const directory = mkdtempSync(join(tmpdir(),'dar-review-links-'));
  const saved = {githubReviewOwner:config.githubReviewOwner,githubReviewAccount:config.githubReviewAccount,githubReviewDb:config.githubReviewDb};
  try {
    Object.assign(config,{githubReviewOwner:'fixture',githubReviewAccount:'11',githubReviewDb:join(directory,'reviews.sqlite')});
    const p = await project();
    const t = await task(p.prefix);
    const body = {taskRef:t.shortId,url:'https://github.com/example/repo/pull/1'};
    expect((await req('POST',path,{...body,taskRef:p.prefix})).status).toBe(404);
    expect((await req('POST',path,body)).status).toBe(200);
    using db = new Database(config.githubReviewDb);
    expect(db.query('SELECT item,url FROM github_pr_links').all()).toEqual([{item:t.shortId,url:body.url}]);
    expect(db.query<{linkedAt:number},[]>('SELECT linkedAt FROM github_pr_links').get()!.linkedAt % 1000).toBe(0);
    expect((await req('PATCH',`/projects/${p.prefix}`,{archived:true,cancelOpen:true})).status).toBe(200);
    expect((await req('POST',path,body)).status).toBe(404);
    expect((await req('DELETE',path,body)).status).toBe(200);
    expect(db.query('SELECT * FROM github_pr_links').all()).toEqual([]);
  } finally {
    Object.assign(config,saved);
    rmSync(directory,{recursive:true});
  }
});
