-- Удаление своего аккаунта из приложения.
--
-- Supabase Auth не отдаёт простому клиенту удаление пользователя: оно есть только у администратора
-- проекта, а админский ключ в клиенте показывать нельзя. Поэтому удаление делает здесь же, над
-- своим аккаунтом, и только после того как слушатель ещё раз введёт свой пароль: функция сверяет
-- его с хешем, который хранит Auth, и удаляет строку из auth.users. Всё остальное (профиль, друзья,
-- «сейчас играет», коды восстановления, переписка) уходит за ней по cascade; аватар из хранилища
-- снимается руками, потому что storage.objects над auth.users не висит.
--
-- Пароль проверяется внутри базы: он никуда не уходит и нигде не остаётся.

create or replace function public.delete_account(password text) returns void
language plpgsql security definer set search_path = '' as $$
declare
    me uuid := auth.uid();
    hash text;
    crypt_schema text;
    ok boolean := false;
begin
    if me is null then raise exception 'not signed in' using errcode = '28000'; end if;
    if password is null or btrim(password) = '' then
        raise exception 'password required' using errcode = '22023';
    end if;

    -- Supabase keeps pgcrypto in its own schema, and which one it is follows the install, so it is
    -- looked up rather than hard-coded.
    select n.nspname into crypt_schema
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where p.proname = 'crypt' and p.pronargs = 2
        limit 1;
    if crypt_schema is null then raise exception 'pgcrypto is not installed' using errcode = '58P01'; end if;

    select u.encrypted_password into hash from auth.users u where u.id = me;
    if hash is null then raise exception 'no account' using errcode = '22023'; end if;

    -- The same check Auth itself makes: crypt() re-hashes the typed password with the stored
    -- password's own salt, so equal hashes mean the password was right.
    execute format('select %I.crypt($1, $2) = $2', crypt_schema) into ok using password, hash;
    if not ok then raise exception 'wrong password' using errcode = '28P01'; end if;

    delete from storage.objects
        where bucket_id = 'avatars' and (storage.foldername(name))[1] = me::text;

    delete from auth.users where id = me;
end;
$$;

revoke execute on function public.delete_account(text) from public, anon;
grant execute on function public.delete_account(text) to authenticated;
