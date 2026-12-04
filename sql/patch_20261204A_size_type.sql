-- ============================================================================
-- 20261204A · 「标码 / 大码」两套数据（幂等，可重复执行）
--
-- 干什么：给榜单条目表与上传台账表各加一列 size_type：
--           'standard' —— 标码（默认值；历史数据加列后自动都是标码）
--           'plus'     —— 大码
--         前台「营销节点榜」左侧新增两个并行按钮「标码 / 大码」：
--           没标注过的数据（历史 + 以后没选的）一律算标码；
--           标注成大码的批次只在大码里出现，两套各自独立，互不覆盖。
--
-- 影响面：只加列 + 加索引，不改任何已有数据（已有行直接取默认值 standard）。
--         重复执行安全（IF NOT EXISTS）。
--
-- 不跑会怎样：前台两个按钮仍能点，但「大码」永远是空的
--             （数据层探测不到该列时按「空集」处理，不会把标码的数据误当大码）。
-- ============================================================================

-- ---------- 1. 榜单条目表 ----------
alter table if exists public.rank_items   add column if not exists size_type text not null default 'standard';
alter table if exists public.event_items  add column if not exists size_type text not null default 'standard';

-- ---------- 2. 上传台账表 ----------
alter table if exists public.rank_batches  add column if not exists size_type text not null default 'standard';
alter table if exists public.event_batches add column if not exists size_type text not null default 'standard';

-- ---------- 3. 索引（前台按尺码过滤 + 后台按槽位计数都会走它） ----------
create index if not exists idx_rank_items_size_type   on public.rank_items   (size_type);
create index if not exists idx_event_items_size_type  on public.event_items  (size_type);
create index if not exists idx_rank_batches_size_type on public.rank_batches (size_type);
create index if not exists idx_event_batches_size_type on public.event_batches (size_type);

-- ---------- 4. 历史数据兜底（把可能存在的空值统一成标码） ----------
update public.rank_items   set size_type = 'standard' where size_type is null or size_type = '';
update public.event_items  set size_type = 'standard' where size_type is null or size_type = '';
update public.rank_batches  set size_type = 'standard' where size_type is null or size_type = '';
update public.event_batches set size_type = 'standard' where size_type is null or size_type = '';

-- 刷新 PostgREST 的结构缓存（否则刚加的列要等一会儿才认）
notify pgrst, 'reload schema';
