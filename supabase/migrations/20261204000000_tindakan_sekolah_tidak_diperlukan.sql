-- PPD boleh menandakan lawatan yang tidak memerlukan tindakan daripada sekolah.
alter table public.rekod_lawatan
  add column tindakan_tidak_diperlukan boolean not null default false;

-- Orang awam perlu membaca penanda ini untuk memaparkan status rekod yang tepat.
grant select (tindakan_tidak_diperlukan) on public.rekod_lawatan to anon;

-- Rekod begini tidak boleh diubah atau dimuat naik lampiran buktinya oleh sekolah.
create or replace function private.rekod_sekolah_saya_terbuka(p_rekod uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.rekod_lawatan r
    where r.id = p_rekod
      and r.sekolah_id = private.sekolah_saya()
      and r.status <> 'Ditutup'
      and not r.tindakan_tidak_diperlukan
  )
$$;

create or replace function public.hantar_maklumbalas(
  p_rekod_id uuid,
  p_maklumbalas text,
  p_status text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sekolah uuid := private.sekolah_saya();
  v_teks text := btrim(coalesce(p_maklumbalas, ''));
  v_status text;
begin
  if v_sekolah is null then
    raise exception 'Akses ditolak.' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('Dalam Tindakan', 'Selesai') then
    raise exception 'Status tindakan tidak sah.';
  end if;
  if char_length(v_teks) = 0 then
    raise exception 'Sila isi maklumbalas dan tindakan sekolah.';
  end if;
  if char_length(v_teks) > 10000 then
    raise exception 'Maklumbalas terlalu panjang (maksimum 10,000 aksara).';
  end if;

  select r.status into v_status
    from public.rekod_lawatan r
   where r.id = p_rekod_id and r.sekolah_id = v_sekolah
   for update;
  if not found then
    raise exception 'Rekod tidak dijumpai.';
  end if;
  if v_status = 'Ditutup' then
    raise exception 'Rekod ini telah disahkan dan ditutup oleh PPD.';
  end if;
  if not private.rekod_sekolah_saya_terbuka(p_rekod_id) then
    raise exception 'PPD menetapkan bahawa rekod ini tidak memerlukan maklumbalas atau tindakan sekolah.';
  end if;

  update public.rekod_lawatan
     set maklumbalas = v_teks,
         status = p_status
   where id = p_rekod_id;
end;
$$;
