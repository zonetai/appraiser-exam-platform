-- 估價師考試學習平台的匿名瀏覽統計。
-- 放在獨立的 exam schema：Zonetai_center 的 public 由中樞應用程式（Payload）管理，這裡不去動它；
-- exam 也沒有開放給 API（anon／authenticated 都沒有權限），只有 Edge Function track 以資料庫連線寫入。
create schema if not exists exam;
comment on schema exam is '估價師考試學習平台（zonetai.github.io/appraiser-exam-platform）的匿名瀏覽統計，由 Edge Function track 寫入，與中樞應用程式無關。';
revoke all on schema exam from anon, authenticated;

create table exam.pageviews (
  id bigint generated always as identity primary key,
  ts timestamptz not null default now(),
  day date not null,                                          -- 臺北時間的日期
  path text not null check (char_length(path) <= 80),         -- 站內頁面，例如 /policies、/question/236
  visitor text not null check (char_length(visitor) <= 32),   -- 當日訪客代碼：日期＋IP＋瀏覽器經金鑰雜湊，隔天就換，無法還原成 IP
  ref_host text check (char_length(ref_host) <= 100),         -- 從哪個網站連進來（只記網域，且只記進站的第一頁）
  device text check (device in ('mobile', 'desktop'))
);
comment on table exam.pageviews is '每換一頁一筆。不存 IP、不用 cookie、不含作答內容。';
create index pageviews_day_idx on exam.pageviews (day);
alter table exam.pageviews enable row level security;
revoke all on exam.pageviews from anon, authenticated;

-- 以下三個檢視給人看：Supabase 後台 → Table Editor → schema 選 exam。
create view exam.stats_daily with (security_invoker = true) as
select day as "日期",
       count(distinct visitor) as "訪客數",
       count(*) as "瀏覽次數",
       count(distinct visitor) filter (where device = 'mobile') as "手機訪客數"
from exam.pageviews
group by day
order by day desc;
comment on view exam.stats_daily is '每日訪客數與瀏覽次數';

create view exam.stats_pages with (security_invoker = true) as
select case split_part(path, '/', 2)
         when '' then '總覽' when 'questions' then '歷年題庫' when 'question' then '題目頁' when 'mock' then '模擬考'
         when 'plan' then '讀書計畫' when 'guide' then '申論答題法' when 'analysis' then '考點分析' when 'predict' then '猜題'
         when 'me' then '我的學習' when 'laws' then '法規與公報' when 'law' then '法規內容' when 'policies' then '政策動態'
         when 'resources' then '公開資料來源' when 'schools' then '補習班比較' when 'about' then '關於' when 'search' then '搜尋'
         else '其他' end as "頁面",
       count(*) as "瀏覽次數",
       count(distinct visitor || day::text) as "訪客人次"
from exam.pageviews
where day >= current_date - 29
group by 1
order by 2 desc;
comment on view exam.stats_pages is '近 30 天各頁面的瀏覽次數';

create view exam.stats_referrers with (security_invoker = true) as
select coalesce(ref_host, '（直接輸入網址、書籤或 App 內開啟）') as "來源",
       count(distinct visitor || day::text) as "訪客人次"
from exam.pageviews
where day >= current_date - 29
  and id in (select min(id) from exam.pageviews where day >= current_date - 29 group by visitor, day)
group by 1
order by 2 desc;
comment on view exam.stats_referrers is '近 30 天訪客從哪裡來（以每位訪客當天的第一頁為準）';

revoke all on exam.stats_daily, exam.stats_pages, exam.stats_referrers from anon, authenticated;
