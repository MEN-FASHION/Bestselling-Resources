-- ============================================================================
-- 20261204B · 大码（plus）独立类目池（幂等，可重复执行）
--
-- 干什么：给「营销节点榜」后台导入面板里的类目下拉分家：
--           标码 —— 继续用前台类目字典 categories（原样，不改一个字）；
--           大码 —— 用这张新表 rank_size_cats 里 size_type='plus' 的那一份，
--                   初始为空，需要哪个类目就在面板上点「自定义添加」加一个，
--                   加进去的只出现在大码，不会污染标码，也不会跑到别的专区。
--         前台「大码」那一栏的类目菜单本来就按数据聚合（有大码数据才出现），
--         所以前台天然是分开的，本表只服务后台「往哪个类目导」这个选择。
--
-- 影响面：只新建一张空表 + 一条唯一索引，不动 categories、不动任何已有数据。
--         重复执行安全（IF NOT EXISTS / DROP POLICY IF EXISTS + CREATE）。
--
-- 不跑会怎样：面板照常能用，只是「大码」的类目下拉永远是空的
--             （数据层探测不到这张表时按「空列表」处理，不会报错，也不会把标码
--              的类目当成大码的类目显示）。表格自带「叶子类目」列时照样能导入。
-- ============================================================================

-- ---------- 1. 表 ----------
create table if not exists public.rank_size_cats (
  id          bigserial primary key,
  size_type   text not null default 'plus',
  name        text not null,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now()
);

comment on table  public.rank_size_cats           is '营销节点榜 · 尺码专属类目池（目前只有大码 plus 用；标码仍用 categories）';
comment on column public.rank_size_cats.size_type is '尺码类型：plus（大码）；standard 预留不用，标码走 categories';
comment on column public.rank_size_cats.name      is '类目名，允许与标码同名（两套各算各的，互不影响）';

-- ---------- 2. 唯一索引（同一尺码下类目名不重复；不同尺码可同名） ----------
create unique index if not exists uniq_rank_size_cats on public.rank_size_cats (size_type, name);

-- ---------- 3. 索引（面板按尺码整表拉一遍，量很小，按 size_type 走） ----------
create index if not exists idx_rank_size_cats_size on public.rank_size_cats (size_type, sort_order, name);

-- ---------- 4. 行级安全：照抄 categories 的读写策略 ----------
-- 权限口径不重新发明：谁能读/写「前台类目字典」，就同样能读/写这份类目池，
-- 避免新表漏配策略变成人人可写。
do $$
declare
  r record; n int := 0; q text;
begin
  for r in
    select * from pg_policies
     where schemaname = 'public' and tablename = 'categories'
  loop
    q := format('create policy %I on public.rank_size_cats as %s for %s to %s %s %s',
      r.policyname, r.permissive, r.cmd, array_to_string(r.roles, ', '),
      case when r.qual       is null then '' else 'using (' || r.qual || ')' end,
      case when r.with_check is null then '' else 'with check (' || r.with_check || ')' end);
    execute 'drop policy if exists ' || quote_ident(r.policyname) || ' on public.rank_size_cats';
    execute q; n := n + 1;
  end loop;
  raise notice 'rank_size_cats 复制 categories 策略 % 条', n;
  if n = 0 then
    raise notice 'categories 上没有策略（可能用 service key 直连），rank_size_cats 也保持无策略';
  end if;
end $$;

alter table public.rank_size_cats enable row level security;

-- ---------- 5. 刷新接口层结构缓存（否则前端会报「schema cache 里找不到表」） ----------
notify pgrst, 'reload schema';

-- ---------- 6. 自检 ----------
select size_type, count(*) as cats
  from public.rank_size_cats
 group by size_type;
