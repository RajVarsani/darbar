import { test, expect } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { githubSubscriptions, writeReviewLink } from './github-subscriptions';

test('ONCALL-266 retains one queued review across ambiguous send and restart, fenced to owning thread', async () => {
  const directory = mkdtempSync(join(tmpdir(),'dar463-'));
  const path = join(directory,'inbox.sqlite');
  let db = new Database(path);
  const accountId = '9001';
  const url = 'https://github.com/example/api/pull/1202';
  const input = {workItemId:'ONCALL-266',url};
  let threadId = 'oncall-thread';
  let reviews: unknown[] = [];
  const deliveries: string[] = [];
  let calls = 0;
  const config = { ownerId: 'raj', route: () => ({projectId:'ONCALL',threadId}),
    reader: { accountId, async get(path: string) {
      calls++;
      return Response.json(path.includes('/reviews?') ? reviews : {base:{repo:{id:201}},number:1202,html_url:url});
    } },
    async send(thread: string, _event: unknown, key: string) {
      expect(thread).toBe('oncall-thread');
      deliveries.push(key);
      if (deliveries.length === 1) throw new Error('lost acknowledgement');
    } };
  try {
    let worker = githubSubscriptions(db,config);
    expect(() => worker.activate(input)).toThrow();
    writeReviewLink(db,'raj',accountId,input.workItemId,url,true);
    worker.activate(input);
    worker.activate(input);
    await worker.sweep();
    expect(calls).toBe(0);
    worker = githubSubscriptions(db,{...config,enabled:true});
    await worker.sweep();
    const review = { id: 8, state:'APPROVED', submitted_at:new Date().toISOString(), user:{id:1,login:'reviewer',type:'User'},
      pull_request_url:'https://api.github.com/repos/example/api/pulls/1202',html_url:url+'#pullrequestreview-8' };
    reviews = [review,review];
    const baseline = db.query('SELECT cursor FROM github_subscriptions').get();
    db.exec("CREATE TRIGGER reject_enqueue BEFORE INSERT ON github_review_outbox BEGIN SELECT RAISE(ABORT,'fixture failure'); END;");
    await expect(worker.sweep()).rejects.toThrow('fixture failure');
    expect(db.query('SELECT cursor FROM github_subscriptions').get()).toEqual(baseline);
    db.exec('DROP TRIGGER reject_enqueue');
    await worker.sweep();
    expect(deliveries).toHaveLength(1);
    db.close();
    db = new Database(path);
    db.run('UPDATE github_review_outbox SET retryAt=0');
    worker = githubSubscriptions(db,{...config,enabled:true});
    threadId = 'other-thread';
    await worker.sweep();
    expect(deliveries).toHaveLength(1);
    threadId = 'oncall-thread';
    await worker.sweep();
    await worker.sweep();
    expect(deliveries).toEqual([deliveries[0]!,deliveries[0]!]);
  } finally { db.close(); rmSync(directory,{recursive:true}); }
});
