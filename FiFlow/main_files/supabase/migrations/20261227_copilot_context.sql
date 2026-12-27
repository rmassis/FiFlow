-- Contexto das conversas do Copiloto IA (modelo híbrido, 27/12/2026).
-- Uma linha por conversa (thread) + mensagens recentes sanitizadas.
-- Memória durável continua sendo só a preferência explícita do usuário
-- (store.copilotPreferences); aqui fica o contexto da conversa, com
-- retenção de 180 dias e soft-delete com desfazer de 30 dias.
-- Reversível: drop table public.copilot_messages, public.copilot_conversations;

create table if not exists public.copilot_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  title text not null default 'Conversa com o Copiloto',
  summary text not null default '',
  message_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_message_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '180 days'),
  deleted_at timestamptz
);

create table if not exists public.copilot_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.copilot_conversations(id) on delete cascade,
  user_id uuid not null,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (char_length(content) <= 4000),
  created_at timestamptz not null default now()
);

create index if not exists copilot_conversations_user_recent_idx
  on public.copilot_conversations (user_id, last_message_at desc);
create index if not exists copilot_messages_conversation_recent_idx
  on public.copilot_messages (conversation_id, created_at desc);
create index if not exists copilot_messages_user_idx
  on public.copilot_messages (user_id);

alter table public.copilot_conversations enable row level security;
alter table public.copilot_messages enable row level security;

drop policy if exists copilot_conversations_own on public.copilot_conversations;
create policy copilot_conversations_own on public.copilot_conversations
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists copilot_messages_own on public.copilot_messages;
create policy copilot_messages_own on public.copilot_messages
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Sem acesso anon. Backend usa a chave de serviço e filtra user_id em
-- toda consulta; authenticated só enxerga o próprio via RLS acima.
revoke all on public.copilot_conversations from anon;
revoke all on public.copilot_messages from anon;
grant select, insert, update, delete on public.copilot_conversations to authenticated, service_role;
grant select, insert, update, delete on public.copilot_messages to authenticated, service_role;
