"""Explicit local-only Supabase integration checks; run from Backend, no credentials.

Every plan is created for the run and removed by exact ID afterwards. Mutating
checks still roll back. Requires the existing kratos-schedule-lab container and
an owner-applied migration 009. Never connects to cloud Supabase.
"""

import json
import subprocess
import sys
import threading
import time
from datetime import date, datetime, timedelta, timezone as dt_timezone
from uuid import uuid4

from app.scheduling_rules import adjustment, initial_schedule
from app.shortening_rules import CannotShorten, preview_shortening

CONTAINER = "supabase_db_kratos-schedule-lab"
TABLES = ("workout_schedule", "schedule_preference", "plan_exercise",
          "workout_log", "routine_day", "routine_exercise")
WEEKDAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")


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


def manual_snapshot():
    """Hash retained phase6/D3 manual accounts outside the six-table fingerprint."""
    owner = ("u.email like 'kratos-local-phase6-%' "
             "or u.email like 'kratos-local-d3-manual-%'")
    return json.loads(pg(f"""
      select jsonb_build_object(
        'users',(select md5(coalesce(jsonb_agg(to_jsonb(u) order by to_jsonb(u)::text)::text,'[]'))
          from public.app_user u where {owner}),
        'assessments',(select md5(coalesce(jsonb_agg(to_jsonb(a) order by to_jsonb(a)::text)::text,'[]'))
          from public.fitness_assessment a join public.app_user u using(user_id) where {owner}),
        'plans',(select md5(coalesce(jsonb_agg(to_jsonb(p) order by to_jsonb(p)::text)::text,'[]'))
          from public.workout_plan p join public.fitness_assessment a using(assessment_id)
          join public.app_user u using(user_id) where {owner}),
        'routine_days',(select md5(coalesce(jsonb_agg(to_jsonb(d) order by to_jsonb(d)::text)::text,'[]'))
          from public.routine_day d join public.workout_plan p using(workout_plan_id)
          join public.fitness_assessment a using(assessment_id)
          join public.app_user u using(user_id) where {owner}),
        'routine_exercises',(select md5(coalesce(jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text)::text,'[]'))
          from public.routine_exercise r join public.routine_day d using(routine_day_id)
          join public.workout_plan p using(workout_plan_id)
          join public.fitness_assessment a using(assessment_id)
          join public.app_user u using(user_id) where {owner})
      );
    """).stdout.strip())


def week_window(today):
    """Monday, Sunday and the last date of the two-week scheduling horizon."""
    monday = today - timedelta(days=today.weekday())
    return monday, monday + timedelta(days=6), monday + timedelta(days=13)


def horizon_dates(today):
    """Every local date from today through Monday+13, one per row."""
    _, _, end = week_window(today)
    return [today + timedelta(days=offset)
            for offset in range((end - today).days + 1)]


def following_weekdays(today, count):
    """Count distinct weekday names starting with today's, wrapping weekly."""
    return [WEEKDAYS[(today.weekday() + offset) % 7] for offset in range(count)]


def local_today(zone):
    return date.fromisoformat(
        pg(f"select timezone({sql_literal(zone)}, now())::date;").stdout.strip())


def offset_zone(offset):
    if offset == 0:
        return "UTC"
    sign = "-" if offset > 0 else "+"
    return f"Etc/GMT{sign}{abs(offset)}"


def pick_zone(predicate):
    """First fixed-offset IANA zone whose local date satisfies predicate."""
    now = datetime.now(dt_timezone.utc)
    order = [0] + [value for pair in zip(range(1, 15), range(-1, -13, -1))
                   for value in pair]
    for offset in order:
        local = (now + timedelta(hours=offset)).date()
        if predicate(local):
            return offset_zone(offset), local
    return None, None


def calendar_matrix():
    """Prove horizon and fallback math for every weekday without changing the clock."""
    monday = date(2026, 12, 7)
    routine = [{"routine_day_id": f"routine-{order}", "day_order": order}
               for order in range(1, 4)]
    for offset in range(7):
        today = monday + timedelta(days=offset)
        dates = horizon_dates(today)
        assert dates[0] == today
        assert dates[-1] == monday + timedelta(days=13)
        assert len(dates) == 15 - today.isoweekday()
        assert all(later - earlier == timedelta(days=1)
                   for earlier, later in zip(dates, dates[1:]))
        assert following_weekdays(today, 3) == [
            WEEKDAYS[(today.weekday() + index) % 7] for index in range(3)]
        _, sunday, _ = week_window(today)
        future = [value for value in dates if today < value <= sunday]
        if today.isoweekday() <= 5:
            assert len(future) >= 2, today
        if today.isoweekday() == 7:
            assert not future
            continue

        days = following_weekdays(today, 3)
        entries = initial_schedule(today, days, routine)
        rows = [{"scheduled_date": item["scheduled_date"],
                 "routine_day_id": item["routine_day_id"],
                 "status": "planned"} for item in entries]
        outstanding = [row for row in rows
                       if row["routine_day_id"] and row["status"] == "planned"
                       and today.isoformat() < row["scheduled_date"] <= sunday.isoformat()]
        assert outstanding, today
        outstanding_weekdays = {
            date.fromisoformat(row["scheduled_date"]).isoweekday()
            for row in outstanding}
        missed = [row["scheduled_date"] for row in rows
                  if row["routine_day_id"] is None
                  and today.isoformat() <= row["scheduled_date"] <= sunday.isoformat()]
        if not missed:
            missed = [row["scheduled_date"] for row in rows
                      if row["routine_day_id"] is None
                      and row["scheduled_date"] <= sunday.isoformat()][:1]
        modified = []
        for row in rows:
            item = dict(row)
            if item["scheduled_date"] in missed:
                item["status"] = "missed"
            modified.append(item)
        new_days = [name for index, name in enumerate(WEEKDAYS, start=1)
                    if index not in outstanding_weekdays][:3]
        result = adjustment(today, days, 45, new_days, 30, routine, modified)
        assert result["fallback"] is True, (today, new_days, result)
        assert len(result["days"]) == len(dates)
        current = result["days"][:8 - today.isoweekday()]
        assert all(item["routine_day_id"] == old["routine_day_id"]
                   for item, old in zip(current, modified))
    print("PASS calendar matrix: horizon, weekday wrap and fallback for Monday through Saturday",
          flush=True)


def create_account(label, zone="UTC"):
    user_id = str(uuid4())
    email = f"kratos-local-suite-{label}-{user_id}@example.test"
    pg(f"""
      begin;
      insert into auth.users (id,email,aud,role) values (
        {sql_literal(user_id)}::uuid,{sql_literal(email)},
        'authenticated','authenticated');
      update public.app_user set timezone={sql_literal(zone)}
        where user_id={sql_literal(user_id)}::uuid;
      commit;
    """)
    return {"user": user_id, "email": email, "zone": zone}


def drop_account(account):
    user = sql_literal(account["user"])
    pg(f"""
      begin;
      delete from public.app_user where user_id={user}::uuid;
      delete from auth.users where id={user}::uuid;
      commit;
    """)


def create_fixture(label, routine_groups, days, minutes, zone, *,
                   sets=3, repetitions="12", exercise_count=3):
    """Create and commit one disposable user, plan, routine and full horizon."""
    user_id, assessment_id, plan_id = (str(uuid4()) for _ in range(3))
    routine_ids = [str(uuid4()) for _ in routine_groups]
    account = sql_literal(user_id)
    assessment = sql_literal(assessment_id)
    plan = sql_literal(plan_id)
    email = f"kratos-local-suite-{label}-{user_id}@example.test"
    today = local_today(zone)
    routine = [{"routine_day_id": routine_id, "day_order": order}
               for order, routine_id in enumerate(routine_ids, start=1)]
    entries = initial_schedule(today, days, routine)

    routine_rows = ",\n".join(
        f"({sql_literal(routine_id)}::uuid,{plan}::uuid,{order},"
        f"{sql_literal('Disposable ' + label + ' day ' + str(order))},"
        f"array[{sql_literal(group)}]::text[],{int(minutes)})"
        for order, (routine_id, group) in
        enumerate(zip(routine_ids, routine_groups), start=1)
    )
    exercise_rows = "\n".join(
        f"""insert into public.routine_exercise (
              routine_day_id,exercise_id,exercise_order,sets,repetitions,rest_seconds)
            select {sql_literal(routine_id)}::uuid,exercise_id,
              row_number() over(order by exercise_id),{int(sets)},
              {sql_literal(repetitions)},90
            from (select exercise_id from public.exercise
              where {sql_literal(group)}=any(muscle_groups)
              order by exercise_id limit {int(exercise_count)}) e;"""
        for routine_id, group in zip(routine_ids, routine_groups)
    )

    pg(f"""
      begin;
      insert into auth.users (id,email,aud,role) values (
        {account}::uuid,{sql_literal(email)},'authenticated','authenticated');
      update public.app_user set timezone={sql_literal(zone)}
        where user_id={account}::uuid;
      insert into public.fitness_assessment (
        assessment_id,user_id,age,sex,weight,height,activity_level,fitness_goal,
        experience_level,preferred_duration,preferred_workout_time,
        available_days,available_equipment
      ) values (
        {assessment}::uuid,{account}::uuid,30,'male',75,175,
        'moderate','maintenance','beginner',{int(minutes)},'18:00',
        {sql_literal(json.dumps(days))}::jsonb,
        '{{"equipment":"bodyweight"}}'::jsonb);
      insert into public.workout_plan (
        workout_plan_id,assessment_id,plan_name,fitness_goal,experience_level
      ) values ({plan}::uuid,{assessment}::uuid,
        {sql_literal('Disposable ' + label + ' plan')},
        'maintenance','beginner');
      insert into public.routine_day (
        routine_day_id,workout_plan_id,day_order,title,target_muscle_groups,target_minutes
      ) values {routine_rows};
      {exercise_rows}
      insert into public.schedule_preference (
        workout_plan_id,available_days,session_minutes,revision
      ) values ({plan}::uuid,{sql_literal(json.dumps(days))}::jsonb,
        {int(minutes)},1);
      set local role service_role;
      set local request.jwt.claim.role='service_role';
      select public.initialize_workout_schedule(
        {account}::uuid,{plan}::uuid,{sql_literal(today)}::date,
        {sql_literal(json.dumps(entries))}::jsonb);
      commit;
    """)
    missing = pg(f"""
      select count(*) from public.routine_day d
      where d.workout_plan_id={plan}::uuid
        and not exists (select 1 from public.routine_exercise r
                        where r.routine_day_id=d.routine_day_id);
    """).stdout.strip()
    assert missing == "0", "Disposable routine needs at least one exercise"
    return {"user": user_id, "assessment": assessment_id, "plan": plan_id,
            "routine": routine_ids, "today": today.isoformat(), "zone": zone}


def load_fixture(plan_id):
    """Read one disposable plan with the same row shape the checks submit."""
    data = json.loads(pg(f"""
      select jsonb_build_object(
        'plan',p.workout_plan_id,'user',u.user_id,
        'today',timezone(u.timezone,now())::date,
        'preference',to_jsonb(pref),
        'routine',(select jsonb_agg(to_jsonb(d) order by d.day_order)
                   from public.routine_day d where d.workout_plan_id=p.workout_plan_id),
        'rows',(select jsonb_agg(jsonb_build_object(
            'schedule_id',s.schedule_id,'scheduled_date',s.scheduled_date,
            'routine_day_id',s.routine_day_id,'status',s.status,
            'workout_duration',s.workout_duration) order by s.scheduled_date)
          from public.workout_schedule s where s.workout_plan_id=p.workout_plan_id
            and s.status<>'cancelled' and s.scheduled_date between
              timezone(u.timezone,now())::date and
              (timezone(u.timezone,now())::date
               - (extract(isodow from timezone(u.timezone,now()))::int-1) + 13)
        ))
      from public.workout_plan p
      join public.fitness_assessment a using(assessment_id)
      join public.app_user u using(user_id)
      join public.schedule_preference pref using(workout_plan_id)
      where p.workout_plan_id={sql_literal(plan_id)}::uuid;
    """).stdout.strip())
    assert data and data["rows"], "Disposable fixture did not load"
    return data


def drop_fixture(record, *, completed_fixture=False):
    """Remove exactly the created IDs, including retained child history."""
    plan = sql_literal(record["plan"])
    user = sql_literal(record["user"])
    assessment = sql_literal(record["assessment"])
    routines = ",".join(sql_literal(value) + "::uuid" for value in record["routine"])
    if completed_fixture:
        pg(f"""
          begin;
          set local session_replication_role='replica';
          delete from public.plan_exercise where schedule_id in
            (select schedule_id from public.workout_schedule where workout_plan_id={plan}::uuid);
          commit;
        """)
    pg(f"""
      begin;
      delete from public.workout_log where schedule_id in
        (select schedule_id from public.workout_schedule where workout_plan_id={plan}::uuid);
      delete from public.plan_exercise where schedule_id in
        (select schedule_id from public.workout_schedule where workout_plan_id={plan}::uuid);
      do $$
      declare v_count integer;
      begin
        loop
          delete from public.workout_schedule s where s.workout_plan_id={plan}::uuid
            and not exists (select 1 from public.workout_schedule child
              where child.rescheduled_from_id=s.schedule_id
                 or child.shortened_from_id=s.schedule_id);
          get diagnostics v_count = row_count;
          exit when not exists (select 1 from public.workout_schedule
                                where workout_plan_id={plan}::uuid);
          if v_count=0 then raise exception 'Disposable schedule history cannot be cleaned'; end if;
        end loop;
      end $$;
      delete from public.schedule_preference where workout_plan_id={plan}::uuid;
      delete from public.routine_exercise where routine_day_id=any(array[{routines}]);
      delete from public.routine_day where workout_plan_id={plan}::uuid;
      delete from public.workout_plan where workout_plan_id={plan}::uuid;
      delete from public.fitness_assessment where assessment_id={assessment}::uuid;
      delete from public.app_user where user_id={user}::uuid;
      delete from auth.users where id={user}::uuid;
      commit;
    """)
    remaining = pg(f"""
      select (select count(*) from auth.users where id={user}::uuid)
        + (select count(*) from public.app_user where user_id={user}::uuid)
        + (select count(*) from public.fitness_assessment where assessment_id={assessment}::uuid)
        + (select count(*) from public.workout_plan where workout_plan_id={plan}::uuid)
        + (select count(*) from public.workout_schedule where workout_plan_id={plan}::uuid);
    """).stdout.strip()
    assert remaining == "0", "Disposable fixture cleanup left rows"


def load_snapshot(schedule_id):
    return json.loads(pg(f"""
      select coalesce(jsonb_agg(jsonb_build_object(
        'schedule_id',e.schedule_id,'exercise_id',e.exercise_id,
        'exercise_order',e.exercise_order,'sets',e.sets,
        'repetitions',e.repetitions,'rest_seconds',e.rest_seconds)
        order by e.exercise_order),'[]'::jsonb)
      from public.plan_exercise e where e.schedule_id={sql_literal(schedule_id)}::uuid;
    """).stdout.strip())


def load_metadata(schedule_id):
    return json.loads(pg(f"""
      select jsonb_agg(jsonb_build_object(
        'exercise_id',e.exercise_id,'exercise_order',e.exercise_order,
        'sets',e.sets,'repetitions',e.repetitions,'rest_seconds',e.rest_seconds,
        'muscle_groups',x.muscle_groups) order by e.exercise_order)
      from public.plan_exercise e join public.exercise x using(exercise_id)
      where e.schedule_id={sql_literal(schedule_id)}::uuid;
    """).stdout.strip())


def shortening_proposal(record, row):
    source = load_snapshot(row["schedule_id"])
    metadata = load_metadata(row["schedule_id"])
    groups = next(day["target_muscle_groups"] for day in record["routine"]
                  if day["routine_day_id"] == row["routine_day_id"])
    preview = preview_shortening(metadata, groups, 30, row["workout_duration"])
    assert preview["outcome"] == "ready", "Disposable workout must be shorten-eligible"
    proposal = [{key: item[key] for key in
                 ("exercise_id", "exercise_order", "sets", "repetitions", "rest_seconds")}
                for item in preview["proposed"]]
    return source, preview, proposal


def horizon_recovery():
    """Missing next week appends without changing retained history or snapshots."""
    start = fingerprint()
    manual_before = manual_snapshot()
    zone = "UTC"
    today = local_today(zone)
    fixture = create_fixture("horizon", ["chest"], [WEEKDAYS[today.weekday()]],
                             75, zone, sets=4, repetitions="20", exercise_count=4)
    try:
        record = load_fixture(fixture["plan"])
        row = next(item for item in record["rows"]
                   if item["routine_day_id"] and item["status"] == "planned")
        source, preview, proposal = shortening_proposal(record, row)
        short_call = ("public.shorten_workout_occurrence("
                      f"{sql_literal(record['user'])}::uuid,"
                      f"{sql_literal(record['plan'])}::uuid,"
                      f"{sql_literal(record['today'])}::date,"
                      f"{sql_literal(row['schedule_id'])}::uuid,"
                      f"{record['preference']['revision']}::bigint,"
                      f"{sql_literal(json.dumps(source))}::jsonb,"
                      f"{sql_literal(json.dumps(proposal))}::jsonb,"
                      f"{preview['estimatedMinutes']}::int)")
        tx(short_call, finish="commit")
        shortened = pg(f"""
          select schedule_id from public.workout_schedule
          where workout_plan_id={sql_literal(record['plan'])}::uuid
            and status='planned' and shortened_from_id={sql_literal(row['schedule_id'])}::uuid;
        """).stdout.strip()
        assert shortened
        with_fixture = fingerprint()
        current = date.fromisoformat(record["today"])
        monday, _, _ = week_window(current)
        next_week = monday + timedelta(days=7)
        end = next_week + timedelta(days=6)
        entries = initial_schedule(current, record["preference"]["available_days"],
                                   record["routine"])
        call = ("public.initialize_workout_schedule("
                f"{sql_literal(record['user'])}::uuid,{sql_literal(record['plan'])}::uuid,"
                f"{sql_literal(record['today'])}::date,"
                f"{sql_literal(json.dumps(entries))}::jsonb)")
        result = pg(f"""
          begin;
          set local role service_role;
          set local request.jwt.claim.role='service_role';
          -- A simulated Monday rollover: the previous week and its history stay,
          -- but the new horizon week is absent. All changes roll back.
          delete from public.plan_exercise where schedule_id in (
            select schedule_id from public.workout_schedule
            where workout_plan_id={sql_literal(record['plan'])}::uuid
              and scheduled_date between {sql_literal(next_week)}::date
                and {sql_literal(end)}::date
          );
          delete from public.workout_schedule where workout_plan_id={sql_literal(record['plan'])}::uuid
            and scheduled_date between {sql_literal(next_week)}::date and {sql_literal(end)}::date;
          update public.workout_schedule set status='completed'
            where schedule_id={sql_literal(shortened)}::uuid;
          insert into public.workout_log(schedule_id,completed_at)
            values ({sql_literal(shortened)}::uuid,now());
          create temp table horizon_before on commit drop as
            select schedule_id,to_jsonb(s) as record,
              (select md5(coalesce(jsonb_agg(to_jsonb(e) order by e.exercise_order)::text,'[]'))
               from public.plan_exercise e where e.schedule_id=s.schedule_id) as snapshot,
              (select count(*) from public.workout_log l where l.schedule_id=s.schedule_id) as logs
            from public.workout_schedule s where workout_plan_id={sql_literal(record['plan'])}::uuid;
          select {call};
          select {call};
          do $$
          begin
            if exists(select 1 from horizon_before b
              left join public.workout_schedule s using(schedule_id)
              where to_jsonb(s) is distinct from b.record
                or (select md5(coalesce(jsonb_agg(to_jsonb(e) order by e.exercise_order)::text,'[]'))
                    from public.plan_exercise e where e.schedule_id=b.schedule_id)
                   is distinct from b.snapshot
                or (select count(*) from public.workout_log l where l.schedule_id=b.schedule_id)
                   is distinct from b.logs) then
              raise exception 'Recovery changed existing occurrence, completed log, or snapshot';
            end if;
            if (select count(*) from public.workout_schedule
              where workout_plan_id={sql_literal(record['plan'])}::uuid and status<>'cancelled'
                and scheduled_date between {sql_literal(next_week)}::date
                  and {sql_literal(end)}::date) <> 7 then
              raise exception 'Missing or duplicated recovered horizon dates';
            end if;
          end $$;
          rollback;
        """)
        assert result.returncode == 0
        assert fingerprint() == with_fixture, "Local lab changed after rollback"
        print("PASS horizon append and repeat preserve completed workout, snapshots and history; lab unchanged",
              flush=True)
    finally:
        drop_fixture(fixture)
        assert fingerprint() == start, "Disposable horizon fixture changed retained data"
        assert manual_snapshot() == manual_before, "Manual accounts changed"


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


def shortened_move():
    """Disposable plan: shortened current-week workout moves, next week stays original."""
    before = fingerprint()
    manual_before = manual_snapshot()
    zone, _ = pick_zone(lambda value: value.isoweekday() <= 5)
    relocation = zone is not None
    if not relocation:
        zone, _ = pick_zone(lambda value: value.isoweekday() != 7)
    assert zone, "No local timezone avoids Sunday"
    today = local_today(zone)
    _, sunday, _ = week_window(today)
    future = [value for value in horizon_dates(today)
              if today < value <= sunday]
    relocation = relocation and len(future) >= 2
    if relocation:
        source_day, target_day = future[0], future[1]
        days = [WEEKDAYS[source_day.weekday()], WEEKDAYS[target_day.weekday()]]
    else:
        source_day, target_day = today, None
        days = [WEEKDAYS[today.weekday()]]
    fixture = create_fixture("short", ["chest"], days, 75, zone,
                             sets=4, repetitions="20", exercise_count=4)
    other = create_account("short-other", zone)
    try:
        record = load_fixture(fixture["plan"])
        expected = [value.isoformat() for value in horizon_dates(today)]
        assert [row["scheduled_date"] for row in record["rows"]] == expected
        assert len(record["routine"]) == 1
        row = next(item for item in record["rows"]
                   if item["routine_day_id"] and item["status"] == "planned"
                   and (not relocation or item["scheduled_date"] > record["today"]))
        _verify_shortened_move(record, row, target_day, before, relocation,
                               other["user"])
    finally:
        drop_fixture(fixture)
        drop_account(other)
        assert fingerprint() == before, "Retained fixtures changed"
        assert manual_snapshot() == manual_before, "Manual accounts changed"
        print("PASS disposable shortening plan removed; retained fingerprints unchanged", flush=True)


def _verify_shortened_move(record, row, target_day, before, relocation, other_user):
    today = date.fromisoformat(record["today"])
    _, sunday, _ = week_window(today)
    base = record["preference"]["revision"]
    source, preview, proposal = shortening_proposal(record, row)
    plan = sql_literal(record["plan"])
    old = sql_literal(row["schedule_id"])
    short_call = f"""public.shorten_workout_occurrence(
      {sql_literal(record['user'])}::uuid,{plan}::uuid,{sql_literal(record['today'])}::date,
      {old}::uuid,{base}::bigint,
      {sql_literal(json.dumps(source))}::jsonb,{sql_literal(json.dumps(proposal))}::jsonb,
      {preview['estimatedMinutes']}::int)"""

    if relocation:
        new_days = [WEEKDAYS[target_day.weekday()]]
        adjusted = adjustment(today, record["preference"]["available_days"],
                              record["preference"]["session_minutes"], new_days, 30,
                              record["routine"], record["rows"])
        assert not adjusted["fallback"]
        expected_date = next(item["scheduled_date"] for item in adjusted["days"]
                             if item["routine_day_id"] == row["routine_day_id"]
                             and item["scheduled_date"] <= sunday.isoformat())
        result = tx(short_call, after=f"""
          select public.adjust_workout_schedule(
            {sql_literal(record['user'])}::uuid,{plan}::uuid,{sql_literal(record['today'])}::date,
            {base + 1}::bigint,
            (select jsonb_agg(jsonb_build_object(
              'schedule_id',s.schedule_id,'scheduled_date',s.scheduled_date,
              'routine_day_id',s.routine_day_id,'status',s.status,
              'workout_duration',s.workout_duration) order by s.scheduled_date)
             from public.workout_schedule s where s.workout_plan_id={plan}::uuid
               and s.status<>'cancelled' and s.scheduled_date between
               {sql_literal(record['today'])}::date and
               ({sql_literal(record['today'])}::date
                - (extract(isodow from {sql_literal(record['today'])}::date)::int - 1) + 13)),
            {sql_literal(json.dumps(new_days))}::jsonb,30::smallint,
            {sql_literal(json.dumps(adjusted['days']))}::jsonb,false);
          select jsonb_build_object(
            'moved',(select count(*) from public.workout_schedule s where
              s.workout_plan_id={plan}::uuid and s.status='planned'
              and s.scheduled_date={sql_literal(expected_date)}::date
              and s.routine_day_id={sql_literal(row['routine_day_id'])}::uuid
              and s.shortened_from_id={old}::uuid
              and s.workout_duration={preview['estimatedMinutes']}),
            'next_week_original',(select count(*) from public.workout_schedule s where
              s.workout_plan_id={plan}::uuid and s.status='planned'
              and s.scheduled_date > ({sql_literal(record['today'])}::date
                - (extract(isodow from {sql_literal(record['today'])}::date)::int - 1) + 6)
              and s.routine_day_id={sql_literal(row['routine_day_id'])}::uuid
              and s.shortened_from_id is null),
            'history',(select count(*) from public.plan_exercise e where e.schedule_id={old}::uuid));
        """)
        details = json.loads(result.stdout.strip().splitlines()[-1])
        assert details["moved"] == 1 and details["next_week_original"] == 1
        assert details["history"] == len(source)

        next_row = next(item for item in record["rows"]
                        if item["routine_day_id"] == row["routine_day_id"]
                        and item["scheduled_date"] > sunday.isoformat())
        next_id = sql_literal(next_row["schedule_id"])
        next_source = [{**item, "schedule_id": next_row["schedule_id"]} for item in source]
        next_call = short_call.replace(f"{old}::uuid", f"{next_id}::uuid").replace(
            sql_literal(json.dumps(source)), sql_literal(json.dumps(next_source)))
        next_date = next(item["scheduled_date"] for item in adjusted["days"]
                         if item["routine_day_id"] == row["routine_day_id"]
                         and item["scheduled_date"] > sunday.isoformat())
        next_output = tx(next_call, after=f"""
          select public.adjust_workout_schedule(
            {sql_literal(record['user'])}::uuid,{plan}::uuid,{sql_literal(record['today'])}::date,
            {base + 1}::bigint,
            (select jsonb_agg(jsonb_build_object(
              'schedule_id',s.schedule_id,'scheduled_date',s.scheduled_date,
              'routine_day_id',s.routine_day_id,'status',s.status,
              'workout_duration',s.workout_duration) order by s.scheduled_date)
             from public.workout_schedule s where s.workout_plan_id={plan}::uuid
               and s.status<>'cancelled' and s.scheduled_date between
               {sql_literal(record['today'])}::date and
               ({sql_literal(record['today'])}::date
                 - (extract(isodow from {sql_literal(record['today'])}::date)::int-1)+13)),
            {sql_literal(json.dumps(new_days))}::jsonb,30::smallint,
            {sql_literal(json.dumps(adjusted['days']))}::jsonb,false);
          select jsonb_build_object(
            'moved',(select count(*) from public.workout_schedule s
              where s.workout_plan_id={plan}::uuid and s.status='planned'
                and s.scheduled_date={sql_literal(next_date)}::date
                and s.shortened_from_id={next_id}::uuid),
            'current_original',(select count(*) from public.workout_schedule s
              where s.workout_plan_id={plan}::uuid and s.status='planned'
                and s.routine_day_id={sql_literal(row['routine_day_id'])}::uuid
                and s.scheduled_date<={sql_literal(sunday)}::date
                and s.shortened_from_id is null));
        """)
        next_check = json.loads(next_output.stdout.strip().splitlines()[-1])
        assert next_check == {"moved": 1, "current_original": 1}, next_check
        print("PASS next-week shortened move leaves current recurring workout original", flush=True)
        assert fingerprint() != before, "Disposable fixture unexpectedly absent"
        print("PASS shortened move retains provenance, next week remains original, rollback intact", flush=True)
    else:
        print("SKIP shortened current-week relocation: fewer than two future weekdays locally",
              flush=True)

    expect_error(short_call.replace(sql_literal(record["user"]), sql_literal(other_user)),
                 "PT403")
    expect_error(short_call, "PT403",
                 before="set local request.jwt.claim.role='authenticated';")
    expect_error(short_call.replace(sql_literal(json.dumps(source)),
                                    sql_literal(json.dumps(source[::-1]))), "PT409")
    unsafe = proposal[:1] if len(proposal) > 1 else []
    expect_error(short_call.replace(sql_literal(json.dumps(proposal)),
                                    sql_literal(json.dumps(unsafe))), "PT422")
    expect_error(short_call, "PT409", before=f"""
      update public.workout_schedule set status='completed' where schedule_id={old}::uuid;
    """)
    rest_id = next(item["schedule_id"] for item in record["rows"]
                   if item["routine_day_id"] is None)
    expect_error(short_call.replace(old, sql_literal(rest_id)), "PT409")
    print("PASS service-only, ownership, stale snapshot, unsafe subset, completed and rest rejections", flush=True)
    _verify_shortening_race(record, row, source, short_call)


def _verify_shortening_race(record, row, source, short_call):
    """Commit the shortening winner; reject a competing availability confirmation."""
    plan = sql_literal(record["plan"])
    account = sql_literal(record["user"])
    original_id = sql_literal(row["schedule_id"])
    base = record["preference"]["revision"]
    command = ["docker", "exec", "-i", CONTAINER, "psql", "-U", "postgres",
               "-d", "postgres", "-X", "-Atq", "-v", "ON_ERROR_STOP=1",
               "-v", "VERBOSITY=verbose"]
    winner = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              stderr=subprocess.PIPE, text=True, bufsize=1)
    try:
        winner.stdin.write(f"""begin;
          set local role service_role;
          set local request.jwt.claim.role='service_role';
          select {short_call};
          select 'SHORTEN_LOCKED';
          select pg_sleep(2);
          commit;
        """)
        winner.stdin.close()
        while True:
            line = winner.stdout.readline()
            assert line, "Shortening transaction stopped before acquiring the plan lock"
            if line.strip() == "SHORTEN_LOCKED":
                break
        started = time.monotonic()
        loser = tx(request(record, ["thu"], 30), ok=False)
        assert time.monotonic() - started >= 1, "Competing availability did not wait"
        assert "PT409" in loser.stderr, loser.stderr
        assert winner.wait(timeout=30) == 0, winner.stderr.read()
    finally:
        if winner.poll() is None:
            winner.wait(timeout=30)
    current = json.loads(pg(f"""
      select jsonb_build_object(
        'revision',(select revision from public.schedule_preference
          where workout_plan_id={plan}::uuid),
        'shortened',(select count(*) from public.workout_schedule s
          where s.workout_plan_id={plan}::uuid and s.status='planned'
            and s.shortened_from_id={original_id}::uuid),
        'other_week_original',(select count(*) from public.workout_schedule s
          where s.workout_plan_id={plan}::uuid and s.status='planned'
            and s.routine_day_id={sql_literal(row['routine_day_id'])}::uuid
            and s.scheduled_date > {sql_literal(row['scheduled_date'])}::date
            and s.shortened_from_id is null),
        'retained_snapshot',(select count(*) from public.plan_exercise
          where schedule_id={original_id}::uuid));
    """).stdout.strip())
    assert current == {"revision": base + 1, "shortened": 1, "other_week_original": 1,
                       "retained_snapshot": len(source)}, current
    short = json.loads(pg(f"""
      select jsonb_build_object(
        'schedule_id',s.schedule_id,
        'source',(select jsonb_agg(jsonb_build_object(
          'schedule_id',e.schedule_id,'exercise_id',e.exercise_id,
          'exercise_order',e.exercise_order,'sets',e.sets,
          'repetitions',e.repetitions,'rest_seconds',e.rest_seconds)
          order by e.exercise_order) from public.plan_exercise e
          where e.schedule_id=s.schedule_id),
        'original',(select jsonb_agg(to_jsonb(r) - 'routine_exercise_id'
          order by r.exercise_order) from public.routine_exercise r
          where r.routine_day_id=s.routine_day_id),
        'target',(select target_minutes from public.routine_day d
          where d.routine_day_id=s.routine_day_id)
      ) from public.workout_schedule s where s.workout_plan_id={plan}::uuid
        and s.status='planned' and s.shortened_from_id={original_id}::uuid;
    """).stdout.strip())
    restored = tx(f"""public.restore_workout_occurrence(
      {account}::uuid,{plan}::uuid,{sql_literal(record['today'])}::date,
      {sql_literal(short['schedule_id'])}::uuid,{base + 1}::bigint,
      {sql_literal(json.dumps(short['source']))}::jsonb,
      {sql_literal(json.dumps(short['original']))}::jsonb,
      {short['target']}::integer)""", after=f"""
      select jsonb_build_object(
        'revision',(select revision from public.schedule_preference
          where workout_plan_id={plan}::uuid),
        'restored',(select count(*) from public.workout_schedule
          where rescheduled_from_id={sql_literal(short['schedule_id'])}::uuid
            and status='planned' and shortened_from_id is null),
        'short_history',(select count(*) from public.plan_exercise
          where schedule_id={sql_literal(short['schedule_id'])}::uuid));
    """)
    restore_check = json.loads(restored.stdout.strip().splitlines()[-1])
    assert restore_check == {"revision": base + 2, "restored": 1,
                             "short_history": len(short["source"])}, restore_check
    expect_error(short_call, "PT409")
    print("PASS committed shortening winner, stale availability loser, restore rollback", flush=True)


def committed_race():
    """Use a new local account and plan; never commit changes to retained fixtures."""
    before = fingerprint()
    manual_before = manual_snapshot()
    user_id, assessment_id, plan_id, routine_id = (str(uuid4()) for _ in range(4))
    account = sql_literal(user_id)
    assessment = sql_literal(assessment_id)
    plan = sql_literal(plan_id)
    routine = sql_literal(routine_id)
    today_text = pg("select timezone('UTC',now())::date;").stdout.strip()
    today = date.fromisoformat(today_text)
    initial = initial_schedule(today, ["mon", "wed", "fri"],
                               [{"routine_day_id": routine_id, "day_order": 1}])
    setup = f"""
      begin;
      insert into auth.users (id,email,aud,role) values
        ({account}::uuid,{sql_literal('kratos-local-d2-race-' + user_id + '@example.test')},
         'authenticated','authenticated');
      update public.app_user set timezone='UTC' where user_id={account}::uuid;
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
        {account}::uuid,{plan}::uuid,{sql_literal(today_text)}::date,
        {sql_literal(json.dumps(initial))}::jsonb);
      commit;
    """
    winner = None
    fixture = {"user": user_id, "assessment": assessment_id, "plan": plan_id,
               "routine": [routine_id]}
    try:
        pg(setup)
        record = load_fixture(plan_id)
        assert [row["scheduled_date"] for row in record["rows"]] == [
            value.isoformat() for value in horizon_dates(today)]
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
        base = record["preference"]["revision"]
        assert base == 1, "Disposable fixture must start at revision 1"
        result = json.loads(pg(f"""
          select jsonb_build_object(
            'revision',(select revision from public.schedule_preference where workout_plan_id={plan}::uuid),
            'days',(select available_days from public.schedule_preference where workout_plan_id={plan}::uuid),
            'minutes',(select session_minutes from public.schedule_preference where workout_plan_id={plan}::uuid),
            'active',(select count(*) from public.workout_schedule where workout_plan_id={plan}::uuid
              and status<>'cancelled' and scheduled_date>={sql_literal(today_text)}::date),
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
            "revision": base + 1, "days": ["tue"], "minutes": 30,
            "active": len(original_ids), "cancelled": 2,
            "originals": len(original_ids), "retained_snapshots": 1,
            "orphaned_snapshots": 0,
        }, result
        print("PASS committed winner, stale loser PT409, retained history and snapshots", flush=True)
    finally:
        if winner is not None and winner.poll() is None:
            winner.wait(timeout=30)
        drop_fixture(fixture)
        assert fingerprint() == before, "Disposable fixture cleanup changed retained data"
        assert manual_snapshot() == manual_before, "Manual accounts changed"
        print("PASS disposable account removed; retained data fingerprints unchanged", flush=True)


def rescheduling_lab():
    """One disposable plan; all move checks roll back and retained data stays intact."""
    before = fingerprint()
    manual_before = manual_snapshot()
    zone, _ = pick_zone(lambda value: value.isoweekday() <= 6)
    today = local_today(zone)
    weekday = WEEKDAYS[today.weekday()]
    record = create_fixture("d4-reschedule", ["chest"], [weekday], 75, zone,
                            sets=4, repetitions="20", exercise_count=4)
    try:
        fixture = load_fixture(record["plan"])
        source = next(row for row in fixture["rows"]
                      if row["scheduled_date"] == fixture["today"])
        target_date = today + timedelta(days=1)
        target = next(row for row in fixture["rows"]
                      if row["scheduled_date"] == target_date.isoformat())
        assert source["routine_day_id"] and target["routine_day_id"] is None
        snapshot = load_snapshot(source["schedule_id"])
        def call(*, user=None, revision=None, ack=True, source_snapshot=None):
            return ("public.reschedule_workout_occurrence("
                    f"{sql_literal(user or fixture['user'])}::uuid,"
                    f"{sql_literal(fixture['plan'])}::uuid,"
                    f"{sql_literal(fixture['today'])}::date,"
                    f"{sql_literal(source['schedule_id'])}::uuid,"
                    f"{sql_literal(source['scheduled_date'])}::date,"
                    f"{sql_literal(target['schedule_id'])}::uuid,"
                    f"{sql_literal(target['scheduled_date'])}::date,"
                    f"{revision if revision is not None else fixture['preference']['revision']}::bigint,"
                    f"{sql_literal(json.dumps(source_snapshot if source_snapshot is not None else snapshot))}::jsonb,"
                    f"{str(ack).lower()}::boolean)")
        expect_error(call(user=str(uuid4())), "PT403")
        expect_error(call(), "PT403",
                     before="set local request.jwt.claim.role='authenticated';")
        expect_error(call(revision=2), "PT409")
        expect_error(call(ack=False), "PT422")
        expect_error(call(source_snapshot=[]), "PT409")
        expect_error(call(), "PT409", before=f"""
          update public.workout_schedule set status='completed'
            where schedule_id={sql_literal(source['schedule_id'])}::uuid;
        """)
        expect_error(call(), "PT409", before=f"""
          update public.workout_schedule set status='missed'
            where schedule_id={sql_literal(target['schedule_id'])}::uuid;
        """)
        result = tx(call(), after=f"""
          select jsonb_build_object(
            'source',(select status from public.workout_schedule
                      where schedule_id={sql_literal(source['schedule_id'])}::uuid),
            'target',(select status from public.workout_schedule
                      where schedule_id={sql_literal(target['schedule_id'])}::uuid),
            'active',(select count(*) from public.workout_schedule
                      where workout_plan_id={sql_literal(fixture['plan'])}::uuid
                        and status<>'cancelled'
                        and scheduled_date between {sql_literal(fixture['today'])}::date
                          and {sql_literal(target['scheduled_date'])}::date),
            'revision',(select revision from public.schedule_preference
                        where workout_plan_id={sql_literal(fixture['plan'])}::uuid),
            'new_workout',(select jsonb_build_object(
              'original_date',s.original_date,
              'from',s.rescheduled_from_id,
              'count',(select count(*) from public.plan_exercise e
                       where e.schedule_id=s.schedule_id))
              from public.workout_schedule s where s.workout_plan_id={sql_literal(fixture['plan'])}::uuid
                and s.scheduled_date={sql_literal(target['scheduled_date'])}::date
                and s.status='planned'));
        """)
        values = [json.loads(line) for line in result.stdout.splitlines() if line.startswith("{")]
        moved, state = values[-2:]
        assert moved["revision"] == 2
        assert state == {
            "source": "cancelled", "target": "cancelled", "active": 2,
            "revision": 2, "new_workout": {
                "original_date": source["scheduled_date"],
                "from": source["schedule_id"], "count": len(snapshot),
            },
        }, state
        unchanged = tx(call(), after=f"""
          select public.adjust_workout_schedule(
            {sql_literal(fixture['user'])}::uuid,
            {sql_literal(fixture['plan'])}::uuid,
            {sql_literal(fixture['today'])}::date,2::bigint,
            (select jsonb_agg(jsonb_build_object(
              'schedule_id',s.schedule_id,'scheduled_date',s.scheduled_date,
              'routine_day_id',s.routine_day_id,'status',s.status,
              'workout_duration',s.workout_duration) order by s.scheduled_date)
              from public.workout_schedule s where
              s.workout_plan_id={sql_literal(fixture['plan'])}::uuid
              and s.status<>'cancelled'
              and s.scheduled_date between {sql_literal(fixture['today'])}::date and
                ({sql_literal(fixture['today'])}::date
                  -(extract(isodow from {sql_literal(fixture['today'])}::date)::int-1)+13)),
            {sql_literal(json.dumps([weekday]))}::jsonb,75::smallint,
            (select jsonb_agg(jsonb_build_object(
              'scheduled_date',s.scheduled_date,'routine_day_id',s.routine_day_id)
              order by s.scheduled_date) from public.workout_schedule s
              where s.workout_plan_id={sql_literal(fixture['plan'])}::uuid
                and s.status<>'cancelled'
                and s.scheduled_date between {sql_literal(fixture['today'])}::date and
                  ({sql_literal(fixture['today'])}::date
                    -(extract(isodow from {sql_literal(fixture['today'])}::date)::int-1)+13)),
            false);
        """)
        results = [json.loads(line) for line in unchanged.stdout.splitlines() if line.startswith("{")]
        assert results[-1]["changed"] is False and results[-1]["revision"] == 2
        baseline, preview, proposal = shortening_proposal(fixture, source)
        short_call = f"""public.shorten_workout_occurrence(
          {sql_literal(fixture['user'])}::uuid,{sql_literal(fixture['plan'])}::uuid,
          {sql_literal(fixture['today'])}::date,
          {sql_literal(source['schedule_id'])}::uuid,1::bigint,
          {sql_literal(json.dumps(baseline))}::jsonb,
          {sql_literal(json.dumps(proposal))}::jsonb,
          {preview['estimatedMinutes']}::int)"""
        shortened = tx(short_call, after=f"""
          select public.reschedule_workout_occurrence(
            {sql_literal(fixture['user'])}::uuid,
            {sql_literal(fixture['plan'])}::uuid,
            {sql_literal(fixture['today'])}::date,
            (select schedule_id from public.workout_schedule
             where workout_plan_id={sql_literal(fixture['plan'])}::uuid
               and scheduled_date={sql_literal(fixture['today'])}::date
               and status='planned')::uuid,
            {sql_literal(fixture['today'])}::date,
            {sql_literal(target['schedule_id'])}::uuid,
            {sql_literal(target['scheduled_date'])}::date,
            2::bigint,
            (select jsonb_agg(jsonb_build_object(
              'schedule_id',e.schedule_id,'exercise_id',e.exercise_id,
              'exercise_order',e.exercise_order,'sets',e.sets,
              'repetitions',e.repetitions,'rest_seconds',e.rest_seconds)
              order by e.exercise_order) from public.plan_exercise e
             where e.schedule_id=(select schedule_id from public.workout_schedule
               where workout_plan_id={sql_literal(fixture['plan'])}::uuid
                 and scheduled_date={sql_literal(fixture['today'])}::date
                 and status='planned')),true::boolean);
          select jsonb_build_object(
            'duration',s.workout_duration,'shortened_from',s.shortened_from_id,
            'exercises',(select count(*) from public.plan_exercise e where e.schedule_id=s.schedule_id),
            'revision',(select revision from public.schedule_preference
                        where workout_plan_id={sql_literal(fixture['plan'])}::uuid))
          from public.workout_schedule s
          where s.workout_plan_id={sql_literal(fixture['plan'])}::uuid
            and s.scheduled_date={sql_literal(target['scheduled_date'])}::date
            and s.status='planned' and s.routine_day_id is not null;
        """)
        shortened_state = json.loads(shortened.stdout.strip().splitlines()[-1])
        assert shortened_state == {
            "duration": preview["estimatedMinutes"],
            "shortened_from": source["schedule_id"],
            "exercises": len(proposal), "revision": 3,
        }, shortened_state
        print("PASS one-day move, history, snapshot, revision and guarded denials", flush=True)
        print("PASS unchanged preferences preserve the manual move and revision", flush=True)
        print("PASS shortened snapshot/provenance survive one-time rescheduling", flush=True)
    finally:
        drop_fixture(record)
        assert fingerprint() == before, "Retained data changed"
        assert manual_snapshot() == manual_before, "Manual accounts changed"


def missed_recovery_lab():
    """Seed only a disposable past occurrence; recovery must retain missed history."""
    before = fingerprint()
    manual_before = manual_snapshot()
    zone, _ = pick_zone(lambda value: 2 <= value.isoweekday() <= 6)
    assert zone, "No local timezone has an earlier weekday and a future rest day"
    today = local_today(zone)
    previous = today - timedelta(days=1)
    record = create_fixture("d4-missed", ["chest"],
                            [WEEKDAYS[previous.weekday()]], 75, zone,
                            sets=4, repetitions="20", exercise_count=4)
    try:
        fixture = load_fixture(record["plan"])
        target = next(row for row in fixture["rows"] if row["scheduled_date"] == fixture["today"])
        next_workout = next(row for row in fixture["rows"] if row["routine_day_id"])
        original = load_snapshot(next_workout["schedule_id"])
        assert target["routine_day_id"] is None and original
        past_id = str(uuid4())
        plan = sql_literal(fixture["plan"])
        past = sql_literal(past_id)
        pg(f"""
          begin;
          insert into public.workout_schedule (
            schedule_id,workout_plan_id,routine_day_id,schedule_type,
            workout_duration,scheduled_date,original_date,status)
          values ({past}::uuid,{plan}::uuid,
            {sql_literal(next_workout['routine_day_id'])}::uuid,'workout',75,
            {sql_literal(previous)}::date,{sql_literal(previous)}::date,'planned');
          insert into public.plan_exercise (
            schedule_id,exercise_id,exercise_order,sets,repetitions,rest_seconds)
          select {past}::uuid,exercise_id,exercise_order,sets,repetitions,rest_seconds
            from public.plan_exercise
            where schedule_id={sql_literal(next_workout['schedule_id'])}::uuid;
          commit;
        """)
        call = (f"public.reschedule_workout_occurrence("
                f"{sql_literal(fixture['user'])}::uuid,{plan}::uuid,"
                f"{sql_literal(today)}::date,{past}::uuid,"
                f"{sql_literal(previous)}::date,"
                f"{sql_literal(target['schedule_id'])}::uuid,"
                f"{sql_literal(today)}::date,1::bigint,"
                f"{sql_literal(json.dumps([{**item, 'schedule_id': past_id} for item in original]))}::jsonb,"
                "true::boolean)")
        output = tx(call, after=f"""
          select jsonb_build_object(
            'old',(select status from public.workout_schedule
                   where schedule_id={past}::uuid),
            'today',(select count(*) from public.workout_schedule
                     where workout_plan_id={plan}::uuid and scheduled_date={sql_literal(today)}::date
                       and status='planned' and routine_day_id is not null),
            'from',(select rescheduled_from_id from public.workout_schedule
                    where workout_plan_id={plan}::uuid and scheduled_date={sql_literal(today)}::date
                      and status='planned' and routine_day_id is not null),
            'revision',(select revision from public.schedule_preference where workout_plan_id={plan}::uuid));
        """)
        state = json.loads(output.stdout.strip().splitlines()[-1])
        assert state == {"old": "missed", "today": 1, "from": past_id, "revision": 2}
        print("PASS missed recovery retains source date/history and does not update on GET", flush=True)
    finally:
        drop_fixture(record)
        assert fingerprint() == before, "Retained data changed"
        assert manual_snapshot() == manual_before, "Manual accounts changed"


def completion_lab():
    """Only newly created local records; verify persistence and exact-ID cleanup."""
    before, manual_before = fingerprint(), manual_snapshot()
    zone, _ = pick_zone(lambda value: value.isoweekday() <= 6)
    assert zone
    today = local_today(zone)
    fixture = create_fixture("d5-completion", ["chest"],
                             [WEEKDAYS[today.weekday()]], 75, zone,
                             sets=4, repetitions="20", exercise_count=4)
    try:
        record = load_fixture(fixture["plan"])
        source = next(row for row in record["rows"] if row["scheduled_date"] == record["today"])
        rest = next(row for row in record["rows"] if row["routine_day_id"] is None)
        future = next(row for row in record["rows"] if row["routine_day_id"]
                      and row["scheduled_date"] > record["today"])

        def call(row=source, *, user=None, revision=1, minutes="40", day=None):
            return ("public.complete_workout_occurrence("
                    f"{sql_literal(user or record['user'])}::uuid,"
                    f"{sql_literal(record['plan'])}::uuid,"
                    f"{sql_literal(day or record['today'])}::date,"
                    f"{sql_literal(row['schedule_id'])}::uuid,"
                    f"{revision}::bigint,{minutes}::smallint)")

        expect_error(call(user=str(uuid4())), "PT403")
        expect_error(call(), "PT403",
                     before="set local request.jwt.claim.role='authenticated';")
        expect_error(call(rest), "PT409")
        expect_error(call(future), "PT409")
        expect_error(call(day=(today + timedelta(days=1)).isoformat()), "PT409")
        expect_error(call(revision=2), "PT409")
        expect_error(call(minutes="601"), "PT422")
        expect_error(call(), "PT409", before=f"""
          update public.workout_schedule set status='completed'
            where schedule_id={sql_literal(source['schedule_id'])}::uuid;
        """)
        expect_error(call(), "P0001", before=f"""
          set local role postgres;
          create function pg_temp.reject_completion_fixture() returns trigger
          language plpgsql as $fn$ begin raise exception 'Forced log failure'; end $fn$;
          create trigger reject_completion_fixture before insert on public.workout_log
            for each row execute function pg_temp.reject_completion_fixture();
          set local role service_role;
        """)
        assert json.loads(pg(f"""
          select jsonb_build_object(
            'status',(select status from public.workout_schedule
              where schedule_id={sql_literal(source['schedule_id'])}::uuid),
            'logs',(select count(*) from public.workout_log
              where schedule_id={sql_literal(source['schedule_id'])}::uuid));
        """).stdout.strip()) == {"status": "planned", "logs": 0}
        result = tx(call(), after=f"""
          select {call(revision=1, minutes="60")};
          select jsonb_build_object(
            'status',(select status from public.workout_schedule
              where schedule_id={sql_literal(source['schedule_id'])}::uuid),
            'revision',(select revision from public.schedule_preference
              where workout_plan_id={sql_literal(record['plan'])}::uuid),
            'logs',(select count(*) from public.workout_log
              where schedule_id={sql_literal(source['schedule_id'])}::uuid),
            'duration',(select duration from public.workout_log
              where schedule_id={sql_literal(source['schedule_id'])}::uuid));
        """)
        first, repeated, saved = (json.loads(line) for line in
                                  result.stdout.strip().splitlines()[-3:])
        assert first["created"] is True
        assert repeated["created"] is False
        expect_error(call(rest), "PT409")
        assert saved == {"status": "completed", "revision": 2, "logs": 1,
                         "duration": 40}, saved
        print("PASS completion idempotency, invalid dates, denied roles, rollback on log failure",
              flush=True)
    finally:
        drop_fixture(fixture)
        assert fingerprint() == before, "Completion fixture changed retained data"
        assert manual_snapshot() == manual_before, "Manual accounts changed"


def completion_races():
    """Competing completion waits for a committed move; no log or partial status survives."""
    before, manual_before = fingerprint(), manual_snapshot()
    zone, _ = pick_zone(lambda value: value.isoweekday() <= 5)
    assert zone
    today = local_today(zone)
    fixture = create_fixture("d5-move-race", ["chest"],
                             [WEEKDAYS[today.weekday()]], 75, zone,
                             sets=4, repetitions="20", exercise_count=4)
    winner = None
    try:
        record = load_fixture(fixture["plan"])
        source = next(row for row in record["rows"] if row["scheduled_date"] == record["today"])
        target = next(row for row in record["rows"]
                      if row["scheduled_date"] == (today + timedelta(days=1)).isoformat())
        snapshot = load_snapshot(source["schedule_id"])
        move = ("public.reschedule_workout_occurrence("
                f"{sql_literal(record['user'])}::uuid,"
                f"{sql_literal(record['plan'])}::uuid,"
                f"{sql_literal(record['today'])}::date,"
                f"{sql_literal(source['schedule_id'])}::uuid,"
                f"{sql_literal(source['scheduled_date'])}::date,"
                f"{sql_literal(target['schedule_id'])}::uuid,"
                f"{sql_literal(target['scheduled_date'])}::date,1::bigint,"
                f"{sql_literal(json.dumps(snapshot))}::jsonb,true::boolean)")
        complete = ("public.complete_workout_occurrence("
                    f"{sql_literal(record['user'])}::uuid,"
                    f"{sql_literal(record['plan'])}::uuid,"
                    f"{sql_literal(record['today'])}::date,"
                    f"{sql_literal(source['schedule_id'])}::uuid,1::bigint,null::smallint)")
        command = ["docker", "exec", "-i", CONTAINER, "psql", "-U", "postgres",
                   "-d", "postgres", "-X", "-Atq", "-v", "ON_ERROR_STOP=1",
                   "-v", "VERBOSITY=verbose"]
        winner = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  stderr=subprocess.PIPE, text=True, bufsize=1)
        winner.stdin.write(f"""begin;
          set local role service_role;
          set local request.jwt.claim.role='service_role';
          select {move};
          select 'MOVE_LOCKED';
          select pg_sleep(2);
          commit;
        """)
        winner.stdin.close()
        while True:
            line = winner.stdout.readline()
            assert line, "Move stopped before locking plan"
            if line.strip() == "MOVE_LOCKED":
                break
        started = time.monotonic()
        stale = tx(complete, ok=False)
        assert time.monotonic() - started >= 1, "Completion did not wait for move"
        assert "PT409" in stale.stderr, stale.stderr
        assert winner.wait(timeout=30) == 0, winner.stderr.read()
        assert json.loads(pg(f"""
          select jsonb_build_object(
            'source',(select status from public.workout_schedule where
              schedule_id={sql_literal(source['schedule_id'])}::uuid),
            'logs',(select count(*) from public.workout_log l
              join public.workout_schedule s using(schedule_id)
              where s.workout_plan_id={sql_literal(record['plan'])}::uuid));
        """).stdout.strip()) == {"source": "cancelled", "logs": 0}
        print("PASS committed move blocks stale concurrent completion without a log", flush=True)
    finally:
        if winner is not None and winner.poll() is None:
            winner.wait(timeout=30)
        drop_fixture(fixture)
        assert fingerprint() == before, "Completion race changed retained data"
        assert manual_snapshot() == manual_before, "Manual accounts changed"


def rescheduling_races():
    """Committed winning move must serialize competing moves and availability."""
    before, manual_before = fingerprint(), manual_snapshot()
    zone, _ = pick_zone(lambda value: value.isoweekday() <= 5)
    assert zone, "No timezone has two later rest days in the week"
    today = local_today(zone)
    for label in ("move", "availability", "availability-first"):
        fixture = create_fixture("d4-race-" + label, ["chest"],
                                 [WEEKDAYS[today.weekday()]], 75, zone,
                                 sets=4, repetitions="20", exercise_count=4)
        winner = None
        try:
            record = load_fixture(fixture["plan"])
            source = next(row for row in record["rows"] if row["scheduled_date"] == record["today"])
            rest = [row for row in record["rows"]
                    if row["scheduled_date"] in ((today + timedelta(days=1)).isoformat(),
                                                 (today + timedelta(days=2)).isoformat())]
            assert len(rest) == 2 and all(row["routine_day_id"] is None for row in rest)
            snapshot = load_snapshot(source["schedule_id"])

            def move(target):
                return ("public.reschedule_workout_occurrence("
                        f"{sql_literal(record['user'])}::uuid,"
                        f"{sql_literal(record['plan'])}::uuid,"
                        f"{sql_literal(record['today'])}::date,"
                        f"{sql_literal(source['schedule_id'])}::uuid,"
                        f"{sql_literal(source['scheduled_date'])}::date,"
                        f"{sql_literal(target['schedule_id'])}::uuid,"
                        f"{sql_literal(target['scheduled_date'])}::date,1::bigint,"
                        f"{sql_literal(json.dumps(snapshot))}::jsonb,true::boolean)")

            new_day = WEEKDAYS[(today.weekday() + 1) % 7]
            adjustment_call = request(record, [new_day], 30)
            loser = (adjustment_call if label == "availability"
                     else move(rest[1] if label == "move" else rest[0]))
            first = adjustment_call if label == "availability-first" else move(rest[0])
            command = ["docker", "exec", "-i", CONTAINER, "psql", "-U", "postgres",
                       "-d", "postgres", "-X", "-Atq", "-v", "ON_ERROR_STOP=1",
                       "-v", "VERBOSITY=verbose"]
            winner = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                      stderr=subprocess.PIPE, text=True, bufsize=1)
            winner.stdin.write(f"""begin;
              set local role service_role;
              set local request.jwt.claim.role='service_role';
              select {first};
              select 'MOVE_LOCKED';
              select pg_sleep(2);
              commit;
            """)
            winner.stdin.close()
            while True:
                line = winner.stdout.readline()
                assert line, "Move winner stopped before locking the plan"
                if line.strip() == "MOVE_LOCKED":
                    break
            started = time.monotonic()
            stale = tx(loser, ok=False)
            assert time.monotonic() - started >= 1, "Competing transaction did not wait"
            assert "PT409" in stale.stderr, stale.stderr
            assert winner.wait(timeout=30) == 0, winner.stderr.read()
            saved = json.loads(pg(f"""
              select jsonb_build_object(
                'revision',(select revision from public.schedule_preference
                  where workout_plan_id={sql_literal(record['plan'])}::uuid),
                'availability',(select available_days from public.schedule_preference
                  where workout_plan_id={sql_literal(record['plan'])}::uuid),
                'active_target',(select count(*) from public.workout_schedule
                  where workout_plan_id={sql_literal(record['plan'])}::uuid
                    and scheduled_date={sql_literal(rest[0]['scheduled_date'])}::date
                    and status='planned' and schedule_type='workout'),
                'other_rest',(select count(*) from public.workout_schedule
                  where workout_plan_id={sql_literal(record['plan'])}::uuid
                    and scheduled_date={sql_literal(rest[1]['scheduled_date'])}::date
                    and status='planned' and schedule_type='rest'),
                'snapshot',(select count(*) from public.plan_exercise e
                  join public.workout_schedule s using(schedule_id)
                  where s.workout_plan_id={sql_literal(record['plan'])}::uuid
                    and s.scheduled_date={sql_literal(rest[0]['scheduled_date'])}::date
                    and s.status='planned'));
            """).stdout.strip())
            assert saved == {
                "revision": 2,
                "availability": [new_day] if label == "availability-first"
                    else [WEEKDAYS[today.weekday()]],
                "active_target": 0 if label == "availability-first" else 1,
                "other_rest": 1,
                "snapshot": 0 if label == "availability-first" else len(snapshot),
            }, saved
            print(f"PASS committed {'availability' if label == 'availability-first' else 'move'}"
                  f" beats stale {'move' if label == 'availability-first' else label} confirmation",
                  flush=True)
        finally:
            if winner is not None and winner.poll() is None:
                winner.wait(timeout=30)
            drop_fixture(fixture)
            assert fingerprint() == before, "Race fixture changed retained records"
            assert manual_snapshot() == manual_before, "Manual accounts changed"

def local_rest_path(request: httpx.Request):
    request.url = request.url.copy_with(
        path=request.url.path.removeprefix("/rest/v1")
    )

def debug_rest_response(response: httpx.Response):
    if response.is_error:
        response.read()
        print("REST ERROR:", response.status_code, response.text)


def main():
    start = fingerprint()
    manual_before = manual_snapshot()
    zone, _ = pick_zone(lambda value: value.isoweekday() != 7)
    assert zone, "No local timezone avoids Sunday"
    today = local_today(zone)
    assert today.isoweekday() != 7
    a_days = following_weekdays(today, 3)
    a = create_fixture("main-a", ["chest", "back", "legs"], a_days, 45, zone)
    b = create_fixture("main-b", ["chest"], ["tue"], 45, zone)
    other = create_account("main-other", zone)
    with_fixtures = fingerprint()
    try:
        three = load_fixture(a["plan"])
        one = load_fixture(b["plan"])
        expected = [value.isoformat() for value in horizon_dates(today)]
        assert [row["scheduled_date"] for row in three["rows"]] == expected
        assert [row["scheduled_date"] for row in one["rows"]] == expected
        assert three["preference"]["revision"] == 1
        assert one["preference"]["revision"] == 1
        print("Disposable three-plan lab, complete current/next horizon, revision 1: confirmed",
              flush=True)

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
                                 user=other["user"]), "PT403")
        check("cross-account plan access denied", ownership)

        def validation():
            base = three["preference"]["revision"]
            expect_error(request(three, ["tue", "thu"], 30,
                                 proposed=[], fallback=False), "PT422")
            expect_error(request(three, ["tue", "thu", "sat"], 30,
                                 today=(today - timedelta(days=1)).isoformat()), "PT409")
            expect_error(request(three, ["tue", "thu", "sat"], 30,
                                 revision=base + 1), "PT409")
            expect_error(request(three, ["tue", "thu", "sat"], 30,
                                 existing=[]), "PT409")
            expect_error(request(three, ["tue", "thu", "sat"], 30,
                                 proposed=[]), "PT409")
        check("validation, local-day, revision, row and proposed-date conflicts", validation)

        def noop():
            pref = three["preference"]
            result = tx(request(three, list(reversed(pref["available_days"])),
                                pref["session_minutes"]))
            payload = json.loads([line for line in result.stdout.splitlines()
                                  if line.startswith("{")][-1])
            assert payload["changed"] is False and payload["revision"] == pref["revision"], payload
        check("no-op keeps revision and occurrences", noop)

        def replace_and_repeat():
            new_days = [name for name in WEEKDAYS
                        if name not in three["preference"]["available_days"]][:3]
            assert len(new_days) == len(three["routine"])
            call = request(three, new_days, 30)
            start_count = len(three["rows"])
            old_ids = "array[" + ",".join(
                f"{sql_literal(row['schedule_id'])}::uuid" for row in three["rows"]
            ) + "]"
            # Existing today stays; every other date is relocated to the new weekdays.
            entries = initial_schedule(date.fromisoformat(three["today"]),
                                       new_days, three["routine"])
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
            base = three["preference"]["revision"]
            assert result["revision"] == base + 1 and result["changed"]
            assert after["active"] == start_count and after["cancelled"] >= 3, after
            assert after["source_links"] == after["cancelled"], after
            assert after["new_exercises"] > 0, after
            assert after["retained_original_rows"] == start_count, after
            assert after["unchanged_active_ids"] >= 1, after
            assert after["retained_cancelled_snapshots"] > 0, after
            assert after["durations_same"] is True, after
            assert after["snapshot_mismatch"] == 0, after
            assert repeat == {"revision": base + 1, "active": start_count,
                              "cancelled": after["cancelled"], "id_mismatch": 0}, repeat
        check("atomic replacement, history, snapshots, unchanged durations, repeat init",
              replace_and_repeat)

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
        check("snapshot failure rolls back every occurrence and preference change",
              rollback_on_snapshot_failure)

        def completed():
            _, sunday, _ = week_window(today)
            target_row = next(row for row in one["rows"]
                              if row["routine_day_id"] and row["status"] == "planned"
                              and row["scheduled_date"] > sunday.isoformat())
            target = target_row["schedule_id"]
            completed_fixture = json.loads(json.dumps(one))
            for row in completed_fixture["rows"]:
                if row["schedule_id"] == target:
                    row["status"] = "completed"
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
            assert json.loads(lines[-2])["revision"] == one["preference"]["revision"] + 1
            retained = json.loads(lines[-1])
            assert retained["id"] == target and retained["status"] == "completed"
            assert retained["logs"] == 1 and retained["snapshots"] > 0, retained
            expect_error(request(completed_fixture, ["mon"], 30), "PT409", before=before)
        check("completed occurrence, log and snapshots retained; moving rejected", completed)

        def fallback():
            current = date.fromisoformat(three["today"])
            monday, sunday, end = week_window(current)
            plan, user = sql_literal(three["plan"]), sql_literal(three["user"])
            base = three["preference"]["revision"]
            rows = [dict(row) for row in three["rows"]]
            outstanding = [row for row in rows
                           if row["routine_day_id"] and row["status"] == "planned"
                           and current.isoformat() < row["scheduled_date"] <= sunday.isoformat()]
            assert outstanding, "Fallback requires a future planned workout"
            outstanding_weekdays = {
                date.fromisoformat(row["scheduled_date"]).isoweekday()
                for row in outstanding}
            missed_dates = [row["scheduled_date"] for row in rows
                            if row["routine_day_id"] is None
                            and current.isoformat() <= row["scheduled_date"] <= sunday.isoformat()]
            if not missed_dates:
                missed_dates = [pg(f"""
                  select scheduled_date from public.workout_schedule
                  where workout_plan_id={plan}::uuid and schedule_type='rest'
                    and scheduled_date between {sql_literal(monday)}::date
                      and {sql_literal(sunday)}::date
                  order by scheduled_date limit 1;
                """).stdout.strip()]
                if not missed_dates[0]:
                    missed_dates = []
            modified = []
            for row in rows:
                item = dict(row)
                if item["scheduled_date"] in missed_dates:
                    item["status"] = "missed"
                modified.append(item)
            new_days = [name for index, name in enumerate(WEEKDAYS, start=1)
                        if index not in outstanding_weekdays][:len(three["routine"])]
            proposed = adjustment(current, three["preference"]["available_days"],
                                  three["preference"]["session_minutes"], new_days, 30,
                                  three["routine"], modified)
            assert proposed["fallback"] is True
            existing_sql = f"""(select jsonb_agg(jsonb_build_object(
                 'schedule_id',s.schedule_id,'scheduled_date',s.scheduled_date,
                 'routine_day_id',s.routine_day_id,'status',s.status,
                 'workout_duration',s.workout_duration) order by s.scheduled_date)
               from public.workout_schedule s where s.workout_plan_id={plan}::uuid
                 and s.status<>'cancelled'
                 and s.scheduled_date between {sql_literal(current)}::date
                   and {sql_literal(end)}::date)"""
            missed_sql = ",".join(sql_literal(value) + "::date" for value in missed_dates)
            missed_filter = (f"scheduled_date in ({missed_sql})"
                             if missed_dates else "false")
            missed_update = (f"""update public.workout_schedule set status='missed'
                where workout_plan_id={plan}::uuid and {missed_filter};"""
                             if missed_dates else "")
            setup = f"""
              {missed_update}
              create temp table original_current on commit drop as
                select schedule_id, scheduled_date from public.workout_schedule
                where workout_plan_id={plan}::uuid
                  and scheduled_date between {sql_literal(current)}::date
                    and {sql_literal(sunday)}::date;
            """
            call = ("public.adjust_workout_schedule("
                    f"{user}::uuid,{plan}::uuid,{sql_literal(current)}::date,{base}::bigint,"
                    f"{existing_sql},{sql_literal(json.dumps(new_days))}::jsonb,"
                    f"30::smallint,{sql_literal(json.dumps(proposed['days']))}::jsonb,true::boolean)")
            output = tx(call, before=setup, after=f"""
              select jsonb_build_object(
                'current_unchanged', (select count(*) from original_current o
                   join public.workout_schedule s using(schedule_id)
                   where s.status <> 'cancelled' and s.scheduled_date=o.scheduled_date),
                'missed_retained', (select count(*) from public.workout_schedule
                   where workout_plan_id={plan}::uuid
                     and {missed_filter}
                     and status='missed'),
                'next_workouts', (select count(*) from public.workout_schedule
                   where workout_plan_id={plan}::uuid and status='planned'
                     and routine_day_id is not null
                     and scheduled_date between {sql_literal(sunday + timedelta(days=1))}::date
                       and {sql_literal(end)}::date),
                'revision', (select revision from public.schedule_preference
                   where workout_plan_id={plan}::uuid));
            """)
            values = [json.loads(line) for line in output.stdout.splitlines()
                      if line.startswith("{")]
            assert values[-2]["revision"] == base + 1 and values[-2]["changed"], values
            assert values[-1] == {
                "current_unchanged": 8 - current.isoweekday(),
                "missed_retained": len(missed_dates),
                "next_workouts": len(three["routine"]),
                "revision": base + 1,
            }, values
        check("insufficient eligible slots: unchanged current week and adjusted next week",
              fallback)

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

        assert fingerprint() == with_fixtures, "Local lab was changed by verification"
        print("PASS all six data fingerprints unchanged after rollback-scoped tests", flush=True)
    finally:
        drop_fixture(a)
        drop_fixture(b)
        drop_account(other)
    assert fingerprint() == start, "Disposable fixtures changed retained data"
    assert manual_snapshot() == manual_before, "Manual accounts changed"
    print("PASS disposable two-plan lab removed; retained fingerprints unchanged", flush=True)


if __name__ == "__main__":
    if sys.argv[1:] == ["--calendar"]:
        calendar_matrix()
    elif sys.argv[1:] == ["--shortening"]:
        shortened_move()
    elif sys.argv[1:] == ["--horizon"]:
        horizon_recovery()
    elif sys.argv[1:] == ["--committed-race"]:
        committed_race()
    elif sys.argv[1:] == ["--rescheduling"]:
        rescheduling_lab()
        missed_recovery_lab()
    elif sys.argv[1:] == ["--rescheduling-races"]:
        rescheduling_races()
    elif sys.argv[1:] == ["--completion"]:
        completion_lab()
    elif sys.argv[1:] == ["--completion-races"]:
        completion_races()
    else:
        main()
