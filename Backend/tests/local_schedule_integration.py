"""Explicit local-only Supabase integration checks; run from Backend, no credentials.

Each mutation is rolled back. Requires the existing kratos-schedule-lab container
and an owner-applied migration 008. Never connects to cloud Supabase.
"""

import json
import subprocess
import sys
import threading
import time
from datetime import date
from uuid import uuid4

from app.scheduling_rules import adjustment, initial_schedule

CONTAINER = "supabase_db_kratos-schedule-lab"
TABLES = ("workout_schedule", "schedule_preference", "plan_exercise",
          "workout_log", "routine_day", "routine_exercise")


def sql_literal(value):
    return "'" + str(value).replace("'", "''") + "'"


def pg(query, *, ok=True):
    command = ["docker", "exec", "-i", CONTAINER, "psql", "-U", "postgres",
               "-d", "postgres", "-X", "-Atq", "-v", "ON_ERROR_STOP=1",
               "-v", "VERBOSITY=verbose"]
    result = subprocess.run(command, input=query, capture_output=True,
                            text=True, timeout=30, check=False)
    if ok and result.returncode:
        raise AssertionError(result.stderr)
    if not ok and not result.returncode:
        raise AssertionError("Expected transaction to fail:\n" + result.stdout)
    return result


def fingerprint():
    entries = ", ".join(
        f"{sql_literal(table)}, (select md5(coalesce(jsonb_agg(to_jsonb(t) "
        f"order by to_jsonb(t)::text)::text, '[]')) from public.{table} t)"
        for table in TABLES
    )
    return json.loads(pg(f"select json_build_object({entries});").stdout.strip())


def fixture():
    query = """
    select jsonb_agg(jsonb_build_object(
      'plan', p.workout_plan_id, 'user', u.user_id,
      'today', timezone(u.timezone,now())::date,
      'preference', to_jsonb(pref),
      'routine', (select jsonb_agg(to_jsonb(d) order by d.day_order)
                  from public.routine_day d where d.workout_plan_id=p.workout_plan_id),
      'rows', (select jsonb_agg(jsonb_build_object(
          'schedule_id',s.schedule_id,'scheduled_date',s.scheduled_date,
          'routine_day_id',s.routine_day_id,'status',s.status,
          'workout_duration',s.workout_duration) order by s.scheduled_date)
        from public.workout_schedule s where s.workout_plan_id=p.workout_plan_id
          and s.status<>'cancelled' and s.scheduled_date between
            timezone(u.timezone,now())::date and
            (timezone(u.timezone,now())::date
             - (extract(isodow from timezone(u.timezone,now()))::int-1) + 13)
      )) order by p.workout_plan_id)
    from public.workout_plan p
    join public.fitness_assessment a using(assessment_id)
    join public.app_user u using(user_id)
    join public.schedule_preference pref using(workout_plan_id);
    """
    data = json.loads(pg(query).stdout.strip())
    assert len(data) >= 2, "Existing lab must have two owned plans"
    return data


def request(f, days, minutes, *, revision=None, user=None, today=None,
            existing=None, proposed=None, fallback=None):
    pref = f["preference"]
    proposal = (adjustment(date.fromisoformat(f["today"]), pref["available_days"],
                           pref["session_minutes"], days, minutes, f["routine"], f["rows"])
                if proposed is None or fallback is None else None)
    return ("public.adjust_workout_schedule("
            f"{sql_literal(user or f['user'])}::uuid, {sql_literal(f['plan'])}::uuid, "
            f"{sql_literal(today or f['today'])}::date, "
            f"{revision if revision is not None else pref['revision']}::bigint, "
            f"{sql_literal(json.dumps(existing if existing is not None else f['rows']))}::jsonb, "
            f"{sql_literal(json.dumps(days))}::jsonb, {minutes}::smallint, "
            f"{sql_literal(json.dumps(proposed if proposed is not None else proposal['days']))}::jsonb, "
            f"{str(fallback if fallback is not None else proposal['fallback']).lower()}::boolean)")


def tx(statement, *, ok=True, before="", after="", finish="rollback"):
    return pg(f"""begin;
      set local role service_role;
      set local request.jwt.claim.role='service_role';
      {before}
      select {statement};
      {after}
      {finish};
    """, ok=ok)


def expect_error(statement, code, *, before=""):
    output = tx(statement, ok=False, before=before)
    assert code in output.stderr, output.stderr


def check(name, fn):
    fn()
    print("PASS", name, flush=True)


def committed_race():
    """Use a new local account and plan; never commit changes to retained fixtures."""
    before = fingerprint()
    user_id, assessment_id, plan_id, routine_id = (str(uuid4()) for _ in range(4))
    account = sql_literal(user_id)
    assessment = sql_literal(assessment_id)
    plan = sql_literal(plan_id)
    routine = sql_literal(routine_id)
    today = pg("select timezone('UTC',now())::date;").stdout.strip()
    initial = initial_schedule(date.fromisoformat(today), ["mon", "wed", "fri"],
                               [{"routine_day_id": routine_id, "day_order": 1}])
    setup = f"""
      begin;
      insert into auth.users (id,email,aud,role) values
        ({account}::uuid,{sql_literal('kratos-local-d2-race-' + user_id + '@example.test')},
         'authenticated','authenticated');
      insert into public.fitness_assessment
        (assessment_id,user_id,age,sex,weight,height,activity_level,fitness_goal,
         experience_level,preferred_duration,preferred_workout_time,available_days,available_equipment)
        values ({assessment}::uuid,{account}::uuid,30,'male',75,175,
          'moderate','maintenance','beginner',45,'18:00',
          '["mon","wed","fri"]'::jsonb,'{{"equipment":"bodyweight"}}'::jsonb);
      insert into public.workout_plan (workout_plan_id,assessment_id,plan_name,fitness_goal,experience_level)
        values ({plan}::uuid,{assessment}::uuid,'Disposable race plan','maintenance','beginner');
      insert into public.routine_day
        (routine_day_id,workout_plan_id,day_order,title,target_muscle_groups,target_minutes)
        values ({routine}::uuid,{plan}::uuid,1,'Race workout',array['chest'],45);
      insert into public.routine_exercise
        (routine_day_id,exercise_id,exercise_order,sets,repetitions,rest_seconds)
        select {routine}::uuid,e.exercise_id,1,2,'8',60
        from public.exercise e order by e.exercise_id limit 1;
      set local role service_role;
      set local request.jwt.claim.role='service_role';
      select public.initialize_workout_schedule(
        {account}::uuid,{plan}::uuid,{sql_literal(today)}::date,
        {sql_literal(json.dumps(initial))}::jsonb);
      commit;
    """
    winner = None
    try:
        pg(setup)
        record = next(f for f in fixture() if f["plan"] == plan_id)
        assert len(record["rows"]) == 15 - date.fromisoformat(today).isoweekday()
        original_ids = [row["schedule_id"] for row in record["rows"]]
        first = request(record, ["tue"], 30)
        second = request(record, ["thu"], 60)
        command = ["docker", "exec", "-i", CONTAINER, "psql", "-U", "postgres",
                   "-d", "postgres", "-X", "-Atq", "-v", "ON_ERROR_STOP=1",
                   "-v", "VERBOSITY=verbose"]
        winner = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  stderr=subprocess.PIPE, text=True, bufsize=1)
        winner.stdin.write(f"""begin;
          set local role service_role;
          set local request.jwt.claim.role='service_role';
          select {first};
          select 'WINNER_LOCKED';
          select pg_sleep(2);
          commit;
        """)
        winner.stdin.close()
        while True:
            line = winner.stdout.readline()
            assert line, "Winning transaction stopped before acquiring its plan lock"
            if line.strip() == "WINNER_LOCKED":
                break
        started = time.monotonic()
        stale = tx(second, ok=False)
        assert time.monotonic() - started >= 1, "Stale request did not wait for the committed winner"
        assert "PT409" in stale.stderr, stale.stderr
        assert winner.wait(timeout=30) == 0, winner.stderr.read()
        assert record["preference"]["revision"] == 1
        result = json.loads(pg(f"""
          select jsonb_build_object(
            'revision',(select revision from public.schedule_preference where workout_plan_id={plan}::uuid),
            'days',(select available_days from public.schedule_preference where workout_plan_id={plan}::uuid),
            'minutes',(select session_minutes from public.schedule_preference where workout_plan_id={plan}::uuid),
            'active',(select count(*) from public.workout_schedule where workout_plan_id={plan}::uuid
              and status<>'cancelled' and scheduled_date>={sql_literal(today)}::date),
            'cancelled',(select count(*) from public.workout_schedule where workout_plan_id={plan}::uuid
              and status='cancelled'),
            'originals',(select count(*) from public.workout_schedule where schedule_id=any(array[
              {','.join(sql_literal(value) + '::uuid' for value in original_ids)}])),
            'retained_snapshots',(select count(*) from public.plan_exercise e
              join public.workout_schedule s using(schedule_id) where s.workout_plan_id={plan}::uuid
                and s.status='cancelled'),
            'orphaned_snapshots',(select count(*) from public.plan_exercise e
              join public.workout_schedule s using(schedule_id) where s.workout_plan_id={plan}::uuid
                and s.schedule_type<>'workout')
          );
        """).stdout.strip())
        assert result == {
            "revision": 2, "days": ["tue"], "minutes": 30,
            "active": len(original_ids), "cancelled": 2,
            "originals": len(original_ids), "retained_snapshots": 1,
            "orphaned_snapshots": 0,
        }, result
        print("PASS committed winner, stale loser PT409, retained history and snapshots", flush=True)
    finally:
        if winner is not None and winner.poll() is None:
            winner.wait(timeout=30)
        pg(f"""
          begin;
          delete from public.workout_log where schedule_id in
            (select schedule_id from public.workout_schedule where workout_plan_id={plan}::uuid);
          delete from public.plan_exercise where schedule_id in
            (select schedule_id from public.workout_schedule where workout_plan_id={plan}::uuid);
          delete from public.workout_schedule where workout_plan_id={plan}::uuid;
          delete from public.schedule_preference where workout_plan_id={plan}::uuid;
          delete from public.routine_exercise where routine_day_id={routine}::uuid;
          delete from public.routine_day where routine_day_id={routine}::uuid;
          delete from public.workout_plan where workout_plan_id={plan}::uuid;
          delete from public.fitness_assessment where assessment_id={assessment}::uuid;
          delete from public.app_user where user_id={account}::uuid;
          delete from auth.users where id={account}::uuid;
          commit;
        """)
        remaining = pg(f"""select
          (select count(*) from auth.users where id={account}::uuid)
          + (select count(*) from public.app_user where user_id={account}::uuid)
          + (select count(*) from public.fitness_assessment where assessment_id={assessment}::uuid)
          + (select count(*) from public.workout_plan where workout_plan_id={plan}::uuid);""").stdout.strip()
        assert remaining == "0" and fingerprint() == before, "Disposable fixture cleanup changed retained data"
        print("PASS disposable account removed; retained data fingerprints unchanged", flush=True)


def main():
    start = fingerprint()
    records = fixture()
    three = next(f for f in records if len(f["routine"]) == 3)
    one = next(f for f in records if len(f["routine"]) == 1)
    assert len(three["rows"]) == 8 and len(one["rows"]) == 8
    assert all(f["preference"]["revision"] == 1 for f in (three, one))
    print("Existing two-plan lab, complete current/next horizon, revision 1: confirmed", flush=True)

    def role():
        output = pg("select has_function_privilege('authenticated',"
                    "'public.adjust_workout_schedule(uuid,uuid,date,bigint,jsonb,jsonb,smallint,jsonb,boolean)',"
                    "'execute'), has_function_privilege('service_role',"
                    "'public.adjust_workout_schedule(uuid,uuid,date,bigint,jsonb,jsonb,smallint,jsonb,boolean)',"
                    "'execute');").stdout.strip()
        assert output == "f|t", output
        expect_error(request(three, ["tue", "thu", "sat"], 30), "PT403",
                     before="set local request.jwt.claim.role='authenticated';")
    check("privileges and direct caller denied", role)

    def ownership():
        expect_error(request(three, ["tue", "thu", "sat"], 30,
                             user=one["user"]), "PT403")
    check("cross-account plan access denied", ownership)

    def validation():
        expect_error(request(three, ["tue", "thu"], 30,
                             proposed=[], fallback=False), "PT422")
        expect_error(request(three, ["tue", "thu", "sat"], 30,
                             today="2026-12-05"), "PT409")
        expect_error(request(three, ["tue", "thu", "sat"], 30,
                             revision=2), "PT409")
        expect_error(request(three, ["tue", "thu", "sat"], 30,
                             existing=[]), "PT409")
        expect_error(request(three, ["tue", "thu", "sat"], 30,
                             proposed=[]), "PT409")
    check("validation, local-day, revision, row and proposed-date conflicts", validation)

    def noop():
        result = tx(request(three, ["fri", "mon", "wed"], 45))
        assert '"changed": false' in result.stdout and '"revision": 1' in result.stdout, result.stdout
    check("no-op keeps revision and occurrences", noop)

    def replace_and_repeat():
        call = request(three, ["tue", "thu", "sat"], 30)
        start_count = len(three["rows"])
        old_ids = "array[" + ",".join(
            f"{sql_literal(row['schedule_id'])}::uuid" for row in three["rows"]
        ) + "]"
        # Existing today stays; next week has three relocated sessions and rest replacements.
        entries = initial_schedule(date.fromisoformat(three["today"]),
                                   ["tue", "thu", "sat"], three["routine"])
        initial = ("public.initialize_workout_schedule("
                   f"{sql_literal(three['user'])}::uuid,{sql_literal(three['plan'])}::uuid,"
                   f"{sql_literal(three['today'])}::date,"
                   f"{sql_literal(json.dumps(entries))}::jsonb)")
        output = tx(call, after=f"""
          select jsonb_build_object(
            'active', (select count(*) from public.workout_schedule
              where workout_plan_id={sql_literal(three['plan'])}::uuid
                and status<>'cancelled' and scheduled_date>={sql_literal(three['today'])}::date),
            'cancelled', (select count(*) from public.workout_schedule
              where workout_plan_id={sql_literal(three['plan'])}::uuid and status='cancelled'),
            'new_exercises', (select count(*) from public.plan_exercise e
              join public.workout_schedule s using(schedule_id)
              where s.workout_plan_id={sql_literal(three['plan'])}::uuid
                and s.rescheduled_from_id is not null and s.status='planned'),
            'source_links', (select count(*) from public.workout_schedule
              where workout_plan_id={sql_literal(three['plan'])}::uuid
                and status='planned' and rescheduled_from_id is not null),
            'retained_original_rows', (select count(*) from public.workout_schedule
              where schedule_id = any({old_ids})),
            'unchanged_active_ids', (select count(*) from public.workout_schedule
              where schedule_id = any({old_ids}) and status <> 'cancelled'),
            'retained_cancelled_snapshots', (select count(*) from public.plan_exercise e
              join public.workout_schedule s using(schedule_id)
              where s.schedule_id = any({old_ids}) and s.status='cancelled'),
            'durations_same', (select bool_and(s.workout_duration=original.workout_duration)
              from public.workout_schedule s
              join public.workout_schedule original on
                original.workout_plan_id=s.workout_plan_id and
                original.routine_day_id=s.routine_day_id and original.status='cancelled'
              where s.workout_plan_id={sql_literal(three['plan'])}::uuid
                and s.status='planned' and s.schedule_type='workout'
                and s.rescheduled_from_id is not null),
            'snapshot_mismatch', (select count(*) from (
              select s.schedule_id from public.workout_schedule s
              where s.workout_plan_id={sql_literal(three['plan'])}::uuid
                and s.status='planned' and s.schedule_type='workout'
                and s.rescheduled_from_id is not null
                and (select jsonb_agg(jsonb_build_object(
                    'exercise_id', e.exercise_id, 'sets', e.sets,
                    'repetitions', e.repetitions, 'rest_seconds', e.rest_seconds,
                    'exercise_order', e.exercise_order) order by e.exercise_order)
                  from public.plan_exercise e where e.schedule_id=s.schedule_id)
                  is distinct from
                  (select jsonb_agg(jsonb_build_object(
                    'exercise_id', r.exercise_id, 'sets', r.sets,
                    'repetitions', r.repetitions, 'rest_seconds', r.rest_seconds,
                    'exercise_order', r.exercise_order) order by r.exercise_order)
                  from public.routine_exercise r where r.routine_day_id=s.routine_day_id)
            ) mismatches));
          create temp table before_repeat on commit drop as select schedule_id
            from public.workout_schedule where workout_plan_id={sql_literal(three['plan'])}::uuid
              and status <> 'cancelled';
          select {initial};
          select jsonb_build_object('revision',(select revision from public.schedule_preference
              where workout_plan_id={sql_literal(three['plan'])}::uuid),
            'active', (select count(*) from public.workout_schedule
              where workout_plan_id={sql_literal(three['plan'])}::uuid
                and status<>'cancelled' and scheduled_date>={sql_literal(three['today'])}::date),
            'cancelled', (select count(*) from public.workout_schedule
              where workout_plan_id={sql_literal(three['plan'])}::uuid and status='cancelled'),
            'id_mismatch',(select count(*) from (
              (select schedule_id from before_repeat
               except select schedule_id from public.workout_schedule
               where workout_plan_id={sql_literal(three['plan'])}::uuid and status <> 'cancelled')
              union all
              (select schedule_id from public.workout_schedule
               where workout_plan_id={sql_literal(three['plan'])}::uuid and status <> 'cancelled'
               except select schedule_id from before_repeat)) differences));
        """)
        lines = [line for line in output.stdout.splitlines() if line.startswith("{")]
        result, after, _, repeat = map(json.loads, lines[-4:])
        assert result["revision"] == 2 and result["changed"]
        assert after["active"] == start_count and after["cancelled"] >= 2, after
        assert after["new_exercises"] > 0 and after["source_links"] >= 2, after
        assert after["retained_original_rows"] == start_count, after
        assert after["unchanged_active_ids"] >= 1, after
        assert after["retained_cancelled_snapshots"] > 0, after
        assert after["durations_same"] is True, after
        assert after["snapshot_mismatch"] == 0, after
        assert repeat == {"revision": 2, "active": start_count,
                          "cancelled": after["cancelled"], "id_mismatch": 0}, repeat
    check("atomic replacement, history, snapshots, unchanged durations, repeat init", replace_and_repeat)

    def rollback_on_snapshot_failure():
        plan = sql_literal(three["plan"])
        setup = """
          set local role postgres;
          create function pg_temp.reject_snapshot() returns trigger
            language plpgsql as $fail$
              begin raise sqlstate 'PT422' using message='Injected snapshot failure'; end
            $fail$;
          create trigger reject_snapshot_test before insert on public.plan_exercise
            for each row execute function pg_temp.reject_snapshot();
          set local role service_role;
        """
        call = request(three, ["tue", "thu", "sat"], 30)
        query = f"""
          do $test$
          declare
            v_before jsonb;
            v_after jsonb;
            v_caught boolean := false;
          begin
            select jsonb_build_object(
              'preference',(select to_jsonb(p) from public.schedule_preference p
                where workout_plan_id={plan}::uuid),
              'schedule',(select jsonb_agg(to_jsonb(s) order by s.schedule_id)
                from public.workout_schedule s where workout_plan_id={plan}::uuid),
              'snapshots',(select jsonb_agg(to_jsonb(e) order by e.plan_exercise_id)
                from public.plan_exercise e join public.workout_schedule s using(schedule_id)
                where s.workout_plan_id={plan}::uuid)) into v_before;
            begin
              perform {call};
            exception when sqlstate 'PT422' then
              v_caught := true;
            end;
            select jsonb_build_object(
              'preference',(select to_jsonb(p) from public.schedule_preference p
                where workout_plan_id={plan}::uuid),
              'schedule',(select jsonb_agg(to_jsonb(s) order by s.schedule_id)
                from public.workout_schedule s where workout_plan_id={plan}::uuid),
              'snapshots',(select jsonb_agg(to_jsonb(e) order by e.plan_exercise_id)
                from public.plan_exercise e join public.workout_schedule s using(schedule_id)
                where s.workout_plan_id={plan}::uuid)) into v_after;
            if not v_caught or v_before is distinct from v_after then
              raise exception 'Failed adjustment left partial changes';
            end if;
          end $test$;
        """
        output = tx("true", before=setup + query)
        assert output.returncode == 0
    check("snapshot failure rolls back every occurrence and preference change", rollback_on_snapshot_failure)

    def completed():
        target = one["rows"][2]["schedule_id"]  # next-week planned workout
        completed_fixture = json.loads(json.dumps(one))
        completed_fixture["rows"][2]["status"] = "completed"
        before = f"""update public.workout_schedule set status='completed'
            where schedule_id={sql_literal(target)}::uuid;
            insert into public.workout_log(schedule_id,completed_at)
            values ({sql_literal(target)}::uuid,now());"""
        same = tx(request(completed_fixture, ["tue"], 30), before=before, after=f"""
          select jsonb_build_object('status',s.status,'id',s.schedule_id,
              'logs',(select count(*) from public.workout_log where schedule_id=s.schedule_id),
              'snapshots',(select count(*) from public.plan_exercise where schedule_id=s.schedule_id))
          from public.workout_schedule s where schedule_id={sql_literal(target)}::uuid;
        """)
        lines = [line for line in same.stdout.splitlines() if line.startswith("{")]
        assert json.loads(lines[-2])["revision"] == 2
        retained = json.loads(lines[-1])
        assert retained["id"] == target and retained["status"] == "completed"
        assert retained["logs"] == 1 and retained["snapshots"] > 0, retained
        expect_error(request(completed_fixture, ["mon"], 30), "PT409", before=before)
    check("completed occurrence, log and snapshots retained; moving rejected", completed)

    def fallback():
        # UTC+14 is already Monday while this lab's UTC/LA clocks are Sunday.
        # All fixture changes, including timezone and new week, roll back.
        monday = date(2026, 12, 7)
        first = initial_schedule(monday, ["mon", "wed", "fri"], three["routine"])
        next_week = initial_schedule(date(2026, 12, 14),
                                     ["tue", "thu", "sat"], three["routine"])[:7]
        desired = first[:7] + next_week
        plan, user = sql_literal(three["plan"]), sql_literal(three["user"])
        existing_sql = f"""(select jsonb_agg(jsonb_build_object(
             'schedule_id',s.schedule_id,'scheduled_date',s.scheduled_date,
             'routine_day_id',s.routine_day_id,'status',s.status,
             'workout_duration',s.workout_duration) order by s.scheduled_date)
           from public.workout_schedule s where s.workout_plan_id={plan}::uuid
             and s.status<>'cancelled'
             and s.scheduled_date between '2026-12-07' and '2026-12-20')"""
        setup = f"""
          update public.app_user set timezone='Pacific/Kiritimati'
            where user_id={user}::uuid;
          select public.initialize_workout_schedule({user}::uuid,{plan}::uuid,
            '2026-12-07'::date,{sql_literal(json.dumps(first))}::jsonb);
          update public.workout_schedule set status='missed'
            where workout_plan_id={plan}::uuid
              and scheduled_date in ('2026-12-08','2026-12-10');
          create temp table original_current on commit drop as
            select schedule_id, scheduled_date from public.workout_schedule
            where workout_plan_id={plan}::uuid
              and scheduled_date between '2026-12-07' and '2026-12-13';
        """
        call = ("public.adjust_workout_schedule("
                f"{user}::uuid,{plan}::uuid,'2026-12-07'::date,1::bigint,"
                f"{existing_sql},{sql_literal(json.dumps(['tue','thu','sat']))}::jsonb,"
                f"30::smallint,{sql_literal(json.dumps(desired))}::jsonb,true::boolean)")
        output = tx(call, before=setup, after=f"""
          select jsonb_build_object(
            'current_unchanged', (select count(*) from original_current o
               join public.workout_schedule s using(schedule_id)
               where s.status <> 'cancelled' and s.scheduled_date=o.scheduled_date),
            'missed_retained', (select count(*) from public.workout_schedule
               where workout_plan_id={plan}::uuid
                 and scheduled_date in ('2026-12-08','2026-12-10')
                 and status='missed'),
            'next_workouts', (select count(*) from public.workout_schedule
               where workout_plan_id={plan}::uuid and status='planned'
                 and routine_day_id is not null
                 and scheduled_date between '2026-12-14' and '2026-12-20'),
            'revision', (select revision from public.schedule_preference
               where workout_plan_id={plan}::uuid));
        """)
        values = [json.loads(line) for line in output.stdout.splitlines()
                  if line.startswith("{")]
        assert values[-2]["revision"] == 2 and values[-2]["changed"], values
        assert values[-1] == {"current_unchanged": 7, "missed_retained": 2,
                              "next_workouts": 3, "revision": 2}, values
    check("insufficient eligible slots: unchanged current week and adjusted next week", fallback)

    def concurrent():
        # The first request holds the plan lock until rollback; the second waits,
        # then succeeds against the unchanged revision. No persistent test writes.
        first = request(three, ["tue", "thu", "sat"], 30)
        second = request(three, ["mon", "thu", "sat"], 30)
        results = {}
        def run_first():
            results["first"] = tx(first, after="select pg_sleep(2);")
        thread = threading.Thread(target=run_first)
        thread.start()
        time.sleep(0.4)
        started = time.monotonic()
        results["second"] = tx(second)
        waited = time.monotonic() - started
        thread.join()
        assert results["first"].returncode == 0
        assert results["second"].returncode == 0
        assert waited >= 1, f"Second request bypassed plan lock ({waited:.2f}s)"
    check("concurrent confirmations serialize on plan lock (first rolled back)", concurrent)

    assert fingerprint() == start, "Local lab was changed by verification"
    print("PASS all six data fingerprints unchanged after rollback-scoped tests", flush=True)


if __name__ == "__main__":
    if sys.argv[1:] == ["--committed-race"]:
        committed_race()
    else:
        main()
