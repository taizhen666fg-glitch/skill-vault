-- Skill Vault 数据库结构：在 Supabase 项目的 SQL Editor 里整段执行一次。
create table if not exists public.skills (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  type text default 'Agent Skill',
  category text default '工具',
  subcategory text default '',
  description text default '',
  source_url text default '',
  install_cmd text default '',
  content text default '',
  tags text[] default '{}',
  updated_at timestamptz default now()
);
alter table public.skills enable row level security;
-- 每个人只能读写自己的仓库
create policy "own skills select" on public.skills for select using (auth.uid() = user_id);
create policy "own skills insert" on public.skills for insert with check (auth.uid() = user_id);
create policy "own skills update" on public.skills for update using (auth.uid() = user_id);
create policy "own skills delete" on public.skills for delete using (auth.uid() = user_id);
