-- MySMTS: kandungan rekod lawatan sulit (2026-12-14)
--
-- Keputusan pemilik sistem (14 Dis 2026), menggantikan sebahagian keputusan
-- 26 Nov 2026 (20261126000000_paparan_awam.sql): dapatan mungkin mengandungi
-- aduan sulit, jadi kandungan rekod hanya boleh dibaca oleh:
--   * pentadbir PPD, dan
--   * sekolah yang dilawati (rekod sekolahnya sendiri).
--
-- Orang awam dan sekolah lain masih melihat SENARAI rekod (sekolah, tarikh,
-- masa, pegawai, jawatan, status dan tarikh-tarikh) melalui
-- public.rekod_paparan(), tetapi dapatan, maklumbalas dan gambar disembunyikan.

-- 1. Senarai rekod untuk semua. Kandungan dikosongkan jika pemanggil bukan
--    pentadbir atau sekolah berkenaan; pelaku dalaman hanya untuk pentadbir.
create or replace function public.rekod_paparan()
returns setof public.rekod_lawatan
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_admin boolean := coalesce(private.adalah_admin(), false);
  v_sekolah uuid := private.sekolah_saya();
  r public.rekod_lawatan;
begin
  for r in select * from public.rekod_lawatan loop
    if not (v_admin or coalesce(r.sekolah_id = v_sekolah, false)) then
      r.dapatan := null;
      r.maklumbalas := null;
    end if;
    if not v_admin then
      r.dicipta_oleh := null;
      r.maklumbalas_oleh := null;
      r.ditutup_oleh := null;
    end if;
    return next r;
  end loop;
end;
$$;
revoke all on function public.rekod_paparan() from public;
grant execute on function public.rekod_paparan() to anon, authenticated;

-- 2. Jadual rekod: tiada lagi bacaan terus oleh orang awam. Pengguna log masuk
--    kembali kepada polisi asal rekod_baca (pentadbir, atau sekolah sendiri).
drop policy if exists rekod_baca_awam on public.rekod_lawatan;
revoke select (id, sekolah_id, tarikh, masa, nama_pegawai, jawatan, dapatan, maklumbalas, status,
               dicipta_pada, dikemaskini_pada, maklumbalas_pada, ditutup_pada, tindakan_tidak_diperlukan)
  on public.rekod_lawatan from anon;

-- 3. Lampiran gambar: hanya pentadbir dan sekolah berkenaan (polisi asal lampiran_baca).
drop policy if exists lampiran_baca_awam on public.lampiran;
revoke select (id, rekod_id, jenis, laluan, dicipta_pada) on public.lampiran from anon;

-- 4. Fail gambar dalam storan: hanya pentadbir dan sekolah berkenaan
--    (polisi asal mysmts_lampiran_baca). URL bertandatangan tidak lagi boleh dijana oleh orang awam.
drop policy if exists mysmts_lampiran_baca_awam on storage.objects;
