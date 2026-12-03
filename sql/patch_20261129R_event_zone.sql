-- ============================================================================
-- 20261129R · 新增「营销节点榜」专区的独立数据表（幂等，可重复执行）
--
-- 干什么：为「营销节点榜」（黑五 / 双11 / 圣诞 / 年货节 这类大促节点榜单）
--         建一套自己的上传台账与榜单条目表，**与趋势上升榜完全不共用**：
--           event_batches —— 上传台账（每次导入一行）
--           event_items   —— 榜单条目（每张图一行）
--         两张表的结构照榜单表复制（列 / 默认值 / 索引 / 约束一并复制），
--         额外加一列 node_date（节点日期，可空）：用于前台节点下拉按日期排序。
--
-- 影响面：只新建两张空表；不动 rank_items / rank_batches 的任何数据与结构。
--         重复执行安全（IF NOT EXISTS / DROP IF EXISTS + CREATE）。
--
-- 不跑会怎样：前台「营销节点榜」与后台对应面板打开后没有表可读，
--             表现为「暂无数据」，导入会直接报错。要启用这个专区必须跑一次。
-- ============================================================================

-- ---------- 1. 复制表结构 ----------
do $$
begin
  if to_regclass('public.rank_items') is null then
    raise exception '缺少 rank_items：请先执行 tools/setup_ranking.sql 再跑本脚本';
  end if;
  if to_regclass('public.rank_batches') is null then
    raise exception '缺少 rank_batches：请先执行 tools/setup_ranking.sql 再跑本脚本';
  end if;
end $$;

create table if not exists public.event_items   (like public.rank_items   including all);
create table if not exists public.event_batches (like public.rank_batches including all);

-- ---------- 2. 节点日期（仅台账需要；条目按节点名聚合即可） ----------
alter table public.event_batches add column if not exists node_date date;
comment on column public.event_batches.node_date is '节点日期（可选）：黑五填 2026-11-27，前台节点下拉按它排序；为空则按上传先后排';

-- ---------- 3. 本域固定标记 ----------
-- 两张表各自只服务「营销节点榜」，source 固定写 event，便于把代码里的
-- 「按域过滤」逻辑原样复用（不需要再判断空值）。
alter table public.event_items   add column if not exists source text;
alter table public.event_batches add column if not exists source text;
alter table public.event_items   alter column source set default 'event';
alter table public.event_batches alter column source set default 'event';

comment on table  public.event_items   is '营销节点榜 · 榜单条目（与 rank_items 结构相同、数据独立）';
comment on table  public.event_batches is '营销节点榜 · 上传台账（与 rank_batches 结构相同、数据独立）';
comment on column public.event_items.period_type  is '固定 event（节点口径）';
comment on column public.event_items.period_label is '节点名，原样存储，例如「2026黑五」';

-- ---------- 4. 索引（常用查询形态） ----------
create index if not exists idx_event_items_period   on public.event_items (period_type, period_label, category);
create index if not exists idx_event_items_site     on public.event_items (site);
create index if not exists idx_event_items_cat      on public.event_items (category);
create index if not exists idx_event_batches_period on public.event_batches (period_type, period_label);

-- ---------- 5. 行级安全：照抄榜单表的策略 ----------
-- 权限口径不重新发明：把 rank_items / rank_batches 上已有的策略原样复制到新表，
-- 这样「谁能读、谁能写」与本专区之外完全一致，不会因为新表漏配策略而变成人人可写。
do $$
declare
  r record; n int := 0; q text;
begin
  for r in
    select * from pg_policies
     where schemaname = 'public' and tablename = 'rank_items'
  loop
    q := format('create policy %I on public.event_items as %s for %s to %s %s %s',
      r.policyname, r.permissive, r.cmd, array_to_string(r.roles, ', '),
      case when r.qual       is null then '' else 'using (' || r.qual || ')' end,
      case when r.with_check is null then '' else 'with check (' || r.with_check || ')' end);
    execute 'drop policy if exists ' || quote_ident(r.policyname) || ' on public.event_items';
    execute q; n := n + 1;
  end loop;
  raise notice 'event_items 复制策略 % 条', n;

  n := 0;
  for r in
    select * from pg_policies
     where schemaname = 'public' and tablename = 'rank_batches'
  loop
    q := format('create policy %I on public.event_batches as %s for %s to %s %s %s',
      r.policyname, r.permissive, r.cmd, array_to_string(r.roles, ', '),
      case when r.qual       is null then '' else 'using (' || r.qual || ')' end,
      case when r.with_check is null then '' else 'with check (' || r.with_check || ')' end);
    execute 'drop policy if exists ' || quote_ident(r.policyname) || ' on public.event_batches';
    execute q; n := n + 1;
  end loop;
  raise notice 'event_batches 复制策略 % 条', n;
end $$;

alter table public.event_items   enable row level security;
alter table public.event_batches enable row level security;

-- ---------- 6. 让接口层刷新表结构缓存 ----------
-- 不加这一句，前端会报「在 schema cache 里找不到表/列」，导入直接 0 条。
notify pgrst, 'reload schema';

-- ---------- 7. 自检 ----------
select table_name, count(*) as columns
  from information_schema.columns
 where table_schema = 'public' and table_name in ('event_items', 'event_batches')
 group by table_name;

select tablename, policyname, cmd
  from pg_policies
 where schemaname = 'public' and tablename in ('event_items', 'event_batches')
 order by tablename, policyname;
