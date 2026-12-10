-- Trang quản trị chung: Gạo, Mây, Borgo
-- Dán toàn bộ file này vào Supabase > SQL Editor > Run (chạy 1 lần).

create table if not exists events (
  id bigserial primary key,
  ts timestamptz not null default now(),
  site text not null,
  type text not null,              -- pageview | booking_submit | order_submit | call_click | map_click | chat_click | booking_open
  path text,
  ref_host text,
  source text,
  campaign text,
  device text,
  country text,
  city text,
  vh text,                         -- mã khách ẩn danh theo ngày (không dùng cookie)
  ip text,                         -- tự xóa sau 30 ngày
  meta jsonb
);
create index if not exists events_site_ts on events (site, ts);
create index if not exists events_ts on events (ts);
create index if not exists events_ip on events (ip) where ip is not null;

create table if not exists presence (
  id text primary key,
  site text not null,
  last_seen timestamptz not null default now(),
  path text,
  source text,
  country text,
  device text
);

create table if not exists orders (
  id bigserial primary key,
  ts timestamptz not null default now(),
  site text not null default 'borgo',
  customer text,
  phone text,
  address text,
  total numeric,
  items int,
  text text,
  ip text
);
create index if not exists orders_ts on orders (ts);

create table if not exists blocked_ips (
  ip text primary key,
  note text,
  created_at timestamptz not null default now()
);

-- Chỉ máy chủ trang quản trị (khóa service) được đọc/ghi. Không ai khác truy cập được.
alter table events enable row level security;
alter table presence enable row level security;
alter table orders enable row level security;
alter table blocked_ips enable row level security;

create or replace function site_tz(p_site text) returns text
language sql immutable as $$
  select case when p_site = 'borgo' then 'Asia/Ho_Chi_Minh' else 'Europe/Budapest' end
$$;

-- Thống kê truy cập cho 1 web (hoặc tất cả nếu p_site null)
create or replace function qt_stats(p_site text, p_from timestamptz, p_to timestamptz)
returns json language sql stable as $$
  with e as (
    select * from events
    where ts >= p_from and ts < p_to and (p_site is null or site = p_site)
  ), pv as (select * from e where type = 'pageview')
  select json_build_object(
    'views', (select count(*) from pv),
    'visitors', (select count(distinct vh) from pv),
    'by_source', coalesce((select json_agg(x order by x.n desc) from
        (select coalesce(source,'Không rõ') as k, count(*) as n from pv group by 1) x), '[]'::json),
    'by_hour', coalesce((select json_agg(x order by x.h) from
        (select extract(hour from ts at time zone site_tz(site))::int as h, count(*) as n from pv group by 1) x), '[]'::json),
    'by_day', coalesce((select json_agg(x order by x.d) from
        (select to_char(ts at time zone site_tz(site), 'YYYY-MM-DD') as d, count(*) as n,
                count(distinct vh) as u from pv group by 1) x), '[]'::json),
    'by_site', coalesce((select json_agg(x order by x.n desc) from
        (select site as k, count(*) as n from pv group by 1) x), '[]'::json),
    'pages', coalesce((select json_agg(x order by x.n desc) from
        (select coalesce(path,'/') as k, count(*) as n from pv group by 1 order by 2 desc limit 10) x), '[]'::json),
    'devices', coalesce((select json_agg(x order by x.n desc) from
        (select coalesce(device,'Không rõ') as k, count(*) as n from pv group by 1) x), '[]'::json),
    'countries', coalesce((select json_agg(x order by x.n desc) from
        (select coalesce(country,'??') as k, count(*) as n from pv group by 1 order by 2 desc limit 10) x), '[]'::json),
    'cities', coalesce((select json_agg(x order by x.n desc) from
        (select coalesce(city,'Không rõ') as k, count(*) as n from pv group by 1 order by 2 desc limit 10) x), '[]'::json),
    'campaigns', coalesce((select json_agg(x order by x.n desc) from
        (select campaign as k, count(*) as n from pv where campaign is not null group by 1 order by 2 desc limit 10) x), '[]'::json),
    'actions', coalesce((select json_agg(x order by x.n desc) from
        (select type as k, count(*) as n from e where type <> 'pageview' group by 1) x), '[]'::json)
  )
$$;

-- IP đáng ngờ: gửi đặt bàn/đặt đồ nhiều lần, hoặc bấm quảng cáo nhiều lần
create or replace function qt_suspicious(p_from timestamptz)
returns json language sql stable as $$
  select coalesce(json_agg(x order by x.score desc), '[]'::json) from (
    select ip,
      count(*) filter (where type in ('booking_submit','order_submit')) as submits,
      count(*) filter (where type = 'pageview' and source like 'Quảng cáo%') as ad_clicks,
      count(*) filter (where type = 'pageview') as views,
      array_agg(distinct site) as sites,
      max(ts) as last_seen,
      count(*) filter (where type in ('booking_submit','order_submit')) * 3
        + count(*) filter (where type = 'pageview' and source like 'Quảng cáo%') * 2
        + count(*) filter (where type = 'pageview') / 10 as score
    from events
    where ts >= p_from and ip is not null
    group by ip
    having count(*) filter (where type in ('booking_submit','order_submit')) >= 3
        or count(*) filter (where type = 'pageview' and source like 'Quảng cáo%') >= 3
        or count(*) filter (where type = 'pageview') >= 40
    limit 100
  ) x
$$;

-- Dọn dữ liệu: giữ truy cập 12 tháng, xóa IP sau 30 ngày
create or replace function qt_cleanup() returns json language plpgsql as $$
declare a int; b int; c int;
begin
  delete from events where ts < now() - interval '12 months'; get diagnostics a = row_count;
  update events set ip = null where ip is not null and ts < now() - interval '30 days'; get diagnostics b = row_count;
  delete from presence where last_seen < now() - interval '1 day'; get diagnostics c = row_count;
  update orders set ip = null where ip is not null and ts < now() - interval '30 days';
  return json_build_object('deleted_events', a, 'ip_cleared', b, 'presence_deleted', c);
end $$;

-- Cấp quyền cho khóa bí mật (service_role) đọc/ghi các bảng và gọi hàm trên
grant usage on schema public to service_role;
grant select, insert, update, delete on table events, presence, orders, blocked_ips to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on function site_tz(text), qt_stats(text, timestamptz, timestamptz), qt_suspicious(timestamptz), qt_cleanup() to service_role;

-- Đánh dấu đơn web Borgo đã được nhân viên check trên POS
alter table orders add column if not exists ack_at timestamptz;
alter table orders add column if not exists ack_by text;
