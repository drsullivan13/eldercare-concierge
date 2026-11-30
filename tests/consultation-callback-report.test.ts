import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("only the verified family can record or correct a pending office callback", async () => {
  const db = await PGlite.create();
  try {
    await db.exec(`
      create schema auth;
      create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, is_anonymous boolean);
      create role anon; create role authenticated; create role service_role;
      create function auth.jwt() returns jsonb language sql stable as $$
        select nullif(current_setting('request.jwt.claims', true),'')::jsonb
      $$;
      create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
      grant usage on schema auth to authenticated;
    `);
    for (const file of [
      "consultation-bookings",
      "consultation-invites",
      "consultation-highlevel",
      "consultation-invites-highlevel",
      "consultation-recovery",
      "consultation-office-callback",
    ])
      await db.exec(readFileSync(`supabase/${file}.sql`, "utf8"));

    const family = randomUUID(),
      outsider = randomUUID(),
      unverified = randomUUID(),
      anonymous = randomUUID();
    await db.query(
      `insert into auth.users values ($1,'owner@example.test',now(),false),($2,'other@example.test',now(),false),
      ($3,'new@example.test',null,false),($4,'anonymous@example.test',now(),true)`,
      [family, outsider, unverified, anonymous],
    );
    async function booking(
      owner: string,
      status: string,
      pending: boolean,
      source = "phone",
    ) {
      const id = randomUUID();
      await db.query(
        `insert into public.consultation_bookings
        (id,user_id,provider_id,agency_name,invitee_email,source,status,window_start,window_end,timezone,office_callback_pending)
        values ($1,$2,$3,'Test office','family@example.test',$4,$5,now(),now()+interval '1 hour','UTC',$6)`,
        [id, owner, randomUUID(), source, status, pending],
      );
      return id;
    }
    const active = await booking(family, "unknown", true);
    const expired = await booking(family, "expired", true);
    const other = await booking(outsider, "unknown", true);
    const pendingFalse = await booking(family, "unknown", false);
    const calendar = await booking(family, "unknown", false, "calendly");
    const searching = await booking(family, "searching", false);
    await db.exec(
      readFileSync(
        "supabase/migrations/20261129235924_consultation_callback_report.sql",
        "utf8",
      ),
    );

    async function asUser(id: string, isAnonymous = false) {
      await db.exec("reset role; set role authenticated;");
      await db.query("select set_config('request.jwt.claims',$1,false)", [
        JSON.stringify({ sub: id, is_anonymous: isAnonymous }),
      ]);
    }
    async function report(
      id: string | null,
      received: boolean | null,
      expected: number | null = 0,
    ) {
      const { rows } = await db.query<{
        value: { reported_at: string | null; revision: number };
      }>("select public.record_consultation_callback($1,$2,$3) as value", [
        id,
        received,
        expected,
      ]);
      return rows[0].value;
    }
    const bookingFacts = async () =>
      (
        await db.query(
          "select to_jsonb(b)-'family_reported_callback_at'-'family_callback_revision' as facts from public.consultation_bookings b order by b.id",
        )
      ).rows;
    const before = await bookingFacts();
    for (const role of ["anon", "service_role"]) {
      await db.exec(`reset role; set role ${role}`);
      await assert.rejects(report(active, true), { code: "42501" });
    }
    for (const user of [unverified, anonymous, randomUUID()]) {
      await asUser(user);
      await assert.rejects(report(active, true), { code: "PT403" });
    }
    await asUser(family, true);
    await assert.rejects(report(active, true), { code: "PT403" });
    await asUser(family);
    await assert.rejects(
      db.query(
        "update public.consultation_bookings set family_reported_callback_at=now() where id=$1",
        [active],
      ),
      { code: "42501" },
    );
    await assert.rejects(report(null, true), { code: "PT400" });
    await assert.rejects(report(active, null), { code: "PT400" });
    for (const id of [other, randomUUID(), pendingFalse, calendar, searching]) {
      await assert.rejects(report(id, true), {
        code: "PT404",
        message: "No eligible callback was found.",
      });
    }
    await assert.rejects(report(active, true, null), { code: "PT400" });
    await assert.rejects(report(active, true, -1), { code: "PT400" });
    await assert.rejects(report(active, false, 1), { code: "PT409" });
    assert.deepEqual(await report(active, false), {
      reported_at: null,
      revision: 0,
    });
    const first = await report(active, true, 0);
    assert.ok(
      first.reported_at && Number.isFinite(Date.parse(first.reported_at)),
    );
    assert.equal(first.revision, 1);
    assert.deepEqual(Object.keys(first).sort(), ["reported_at", "revision"]);
    assert.deepEqual(await report(active, true, 0), first);
    await assert.rejects(report(active, true, 2), { code: "PT409" });
    await assert.rejects(report(active, false, 0), { code: "PT409" });
    const cleared = { reported_at: null, revision: 2 };
    assert.deepEqual(await report(active, false, first.revision), cleared);
    assert.deepEqual(await report(active, false, first.revision), cleared);
    // The original report command arrives late after a deliberate correction.
    await assert.rejects(report(active, true, 0), { code: "PT409" });
    assert.deepEqual(await report(active, false, 2), cleared);
    const second = await report(active, true, 2);
    assert.ok(second.reported_at);
    assert.equal(second.revision, 3);
    await assert.rejects(report(active, false, first.revision), {
      code: "PT409",
    });
    assert.deepEqual(await report(active, true, 2), second);
    assert.ok((await report(expired, true, 0)).reported_at);
    await asUser(outsider);
    await assert.rejects(report(active, false, second.revision), {
      code: "PT404",
    });
    const { rows } = await db.query(
      "select family_reported_callback_at from public.consultation_bookings order by id",
    );
    assert.deepEqual(rows, [{ family_reported_callback_at: null }]);
    await db.exec("reset role");
    assert.deepEqual(await bookingFacts(), before);
  } finally {
    await db.close();
  }
});
