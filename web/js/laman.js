// MySMTS — satu halaman untuk semua (reka bentuk asal).
//   * Orang awam: melihat semua rekod; borang dikunci.
//   * Sekolah: mengisi Bahagian B bagi rekod sekolahnya sendiri dalam borang kiri.
//   * Admin PPD: mencipta/mengemas kini/memadam rekod dalam borang kiri, serta
//     tab Sekolah dan Log Audit.
// Kebenaran sebenar dikuatkuasakan oleh RLS dalam pangkalan data.
import { sb, konfigSah, dapatkanProfil, tetapKataLaluanPentadbir, BALDI } from './klien.js';
import {
  $, $$, esc, formatTarikh, formatMasa, formatCapMasa, tarikhHariIni, masaSekarang, STATUS, kelasStatus, labelStatus,
  toast, mesejRalat, setSibuk, paparMesej, mampatGambar, sahkan, bersihCarian,
  EMEL_SAH, normalEmel, semakKekuatanKataLaluan, alamatLaman,
} from './util.js';
import { isiCetakan, cetakBekas } from './cetakan.js';

const SAIZ_HALAMAN = 20;
const MAKS_GAMBAR = 10;
const TEMPOH_URL_SAAT = 3600;
const SAIZ_AUDIT = 50;
const PILIH_REKOD = [
  'id', 'sekolah_id', 'tarikh', 'masa', 'nama_pegawai', 'jawatan', 'dapatan', 'maklumbalas', 'status', 'tindakan_tidak_diperlukan',
  'dicipta_pada', 'maklumbalas_pada', 'ditutup_pada', 'lampiran(id,jenis,laluan,dicipta_pada)',
].join(',');
const PILIH_REKOD_AWAM = PILIH_REKOD.replace(',lampiran(id,jenis,laluan,dicipta_pada)', '');
const PILIH_REKOD_LOG_MASUK = PILIH_REKOD.replace('lampiran(id,jenis,laluan,dicipta_pada)', 'lampiran(id,jenis,laluan,dimuat_naik_oleh,dicipta_pada)');

const keadaan = {
  profil: null,
  sekolah: [], // admin: dengan emel & aktif; lain-lain: id, nama, kod sahaja
  penapis: { carian: '', status: 'SEMUA', sekolahId: '' },
  rekodAnalisis: [],
  rekod: [],
  rekodSaya: [], // sekolah: rekod lawatan sekolah sendiri yang belum ditutup (untuk pilihan borang)
  rekodSayaDitutup: 0, // sekolah: bilangan rekod yang telah disahkan & ditutup oleh PPD
  rekodSayaTiadaTindakan: 0,
  jumlah: 0,
  urlGambar: new Map(), // laluan -> { url, tamat }
  auditDari: 0,
  paparan: 'rekod',
};
let nomborMuat = 0;
let logKeluarSendiri = false;
let borang = null; // keadaan borang kiri

const admin = () => keadaan.profil?.peranan === 'admin';
const sekolahSaya = () => (keadaan.profil?.peranan === 'sekolah' ? keadaan.profil.sekolah?.id || null : null);
const idRekodPautan = () => new URLSearchParams(window.location.search).get('rekod');
// Sekolah hanya boleh mengurus Bahagian B rekod sendiri yang belum disahkan & ditutup oleh PPD.
const bolehUrus = (r) => admin() || Boolean(sekolahSaya() && sekolahSaya() === r.sekolah_id && r.status !== 'Ditutup' && !r.tindakan_tidak_diperlukan);
const labelStatusRekod = (r) => r.tindakan_tidak_diperlukan ? 'Tidak Perlu Maklumbalas' : labelStatus(r.status);
const kelasStatusRekod = (r) => r.tindakan_tidak_diperlukan ? 'lencana-tidak-perlu' : kelasStatus(r.status);
const muatSemulaHalaman = (cari = '') => {
  const param = new URLSearchParams(cari.replace(/^\?/, ''));
  if (!param.has('rekod') && idRekodPautan()) param.set('rekod', idRekodPautan());
  window.location.replace(alamatLaman() + (param.size ? `?${param}` : ''));
};

// =====================================================================
// Kepala: jam & pengguna
// =====================================================================

function mulaJam() {
  const kemas = () => {
    const kini = new Date();
    $('#jamMasa').textContent = kini.toLocaleTimeString('ms-MY');
    $('#jamTarikh').textContent = kini.toLocaleDateString('ms-MY', {
      weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
    });
  };
  kemas();
  setInterval(kemas, 1000);
}

function paparPengguna() {
  const p = keadaan.profil;
  const masuk = Boolean(p?.peranan);
  $('#btnBukaLogMasuk').hidden = masuk;
  $('#lencanaPengguna').hidden = !masuk;
  $('#btnKataLaluanSaya').hidden = !admin();
  $('#btnRekodBaru').hidden = masuk && !admin();
  $('#navTab').hidden = !admin();
  if (!masuk) return;
  $('#penggunaPeranan').textContent = admin() ? 'Admin PPD' : 'Sekolah';
  $('#penggunaNama').textContent = admin() ? (p.nama || p.emel) : (p.sekolah?.nama || p.emel);
  $('#penggunaNama').title = p.emel || '';
}

async function muatPengguna() {
  keadaan.profil = null;
  const { data } = await sb.auth.getSession();
  if (data.session) {
    try {
      const profil = await dapatkanProfil();
      if (profil?.peranan) keadaan.profil = profil;
      else await sb.auth.signOut({ scope: 'local' });
    } catch {
      await sb.auth.signOut({ scope: 'local' });
    }
  }
  paparPengguna();
}

// =====================================================================
// Sekolah (rujukan)
// =====================================================================

async function muatSekolah() {
  if (admin()) {
    const { data, error } = await sb.from('sekolah').select('id,nama,kod,emel,aktif,dicipta_pada').order('nama');
    if (error) throw error;
    keadaan.sekolah = data;
  } else {
    const { data, error } = await sb.rpc('sekolah_awam');
    if (error) throw error;
    keadaan.sekolah = data || [];
  }
  $('#penapisSekolah').innerHTML = '<option value="">Semua sekolah</option>' + keadaan.sekolah
    .map((s) => `<option value="${esc(s.id)}">${esc(s.nama)}${s.kod ? ` (${esc(s.kod)})` : ''}</option>`)
    .join('');
  $('#penapisSekolah').value = keadaan.penapis.sekolahId;
}

const cariSekolah = (id) => keadaan.sekolah.find((s) => s.id === id);
const namaSekolah = (id) => cariSekolah(id)?.nama || '';
const kodSekolah = (id) => cariSekolah(id)?.kod || '';

// =====================================================================
// Rekod lawatan
// =====================================================================

function terapPenapis(q, denganStatus) {
  const p = keadaan.penapis;
  if (denganStatus && p.status === 'TIDAK_PERLU_TINDAKAN') q = q.eq('tindakan_tidak_diperlukan', true);
  else if (denganStatus && p.status !== 'SEMUA') {
    q = q.eq('status', p.status).eq('tindakan_tidak_diperlukan', false);
  }
  if (p.sekolahId) q = q.eq('sekolah_id', p.sekolahId);
  const c = bersihCarian(p.carian);
  if (c) {
    const syarat = ['nama_pegawai', 'jawatan', 'dapatan', 'maklumbalas'].map((k) => `${k}.ilike.*${c}*`);
    const kecil = c.toLowerCase();
    const idSekolah = keadaan.sekolah
      .filter((s) => s.nama.toLowerCase().includes(kecil) || (s.kod || '').toLowerCase().includes(kecil))
      .map((s) => s.id)
      .slice(0, 100);
    if (idSekolah.length) syarat.push(`sekolah_id.in.(${idSekolah.join(',')})`);
    q = q.or(syarat.join(','));
  }
  return q;
}

/**
 * Senarai rekod untuk semua peranan melalui public.rekod_paparan(): pangkalan data menyembunyikan
 * kandungan (dapatan, maklumbalas) yang bukan milik pemanggil. Jika fungsi itu belum dipasang
 * (migrasi 20261214000000 belum dijalankan), guna jadual rekod_lawatan seperti sebelum ini.
 * @param {string} pilih  lajur untuk rekod_paparan
 * @param {object} opsyen  { count, head }
 * @param {(q: any) => any} terap  tambah penapis/susunan/julat
 * @param {string} [pilihJadual]  lajur untuk jadual lama (lalai: sama dengan pilih)
 */
let adaRekodPaparan = true;
async function tanyaRekod(pilih, opsyen, terap, pilihJadual = pilih) {
  if (adaRekodPaparan) {
    const hasil = await terap(sb.rpc('rekod_paparan', {}, opsyen).select(pilih));
    const tiadaFungsi = hasil.error && (hasil.error.code === 'PGRST202' || /rekod_paparan/.test(hasil.error.message || ''));
    if (!tiadaFungsi) return hasil;
    adaRekodPaparan = false;
  }
  return terap(sb.from('rekod_lawatan').select(pilihJadual, opsyen));
}

async function muatStatistik() {
  const kira = (status, perlu) => tanyaRekod('id', { count: 'exact', head: true }, (q) => {
    if (status) q = q.eq('status', status);
    if (perlu !== undefined) q = q.eq('tindakan_tidak_diperlukan', perlu);
    return q;
  });
  const hasil = await Promise.all([
    kira(null), kira('Menunggu Maklumbalas', false), kira('Selesai', false), kira('Ditutup', false), kira(null, true),
  ]);
  ['#statJumlah', '#statMenunggu', '#statSelesai', '#statDitutup', '#statTiadaTindakan'].forEach((s, i) => {
    $(s).textContent = hasil[i].error ? '–' : String(hasil[i].count ?? 0);
  });
}

async function muatRekod({ tambah = false } = {}) {
  const nombor = ++nomborMuat;
  const senarai = $('#senaraiRekod');
  const btnLagi = $('#btnLagi');
  senarai.setAttribute('aria-busy', 'true');
  if (!tambah && !keadaan.rekod.length) senarai.innerHTML = '<div class="kad kosong"><p class="memuat">Memuatkan rekod</p></div>';
  setSibuk(btnLagi, true);

  const dari = tambah ? keadaan.rekod.length : 0;
  // Orang awam tidak boleh membaca jadual lampiran: senarai tanpa gambar.
  const pilih = keadaan.profil ? PILIH_REKOD_LOG_MASUK : PILIH_REKOD_AWAM;
  const pilihJadual = keadaan.profil ? PILIH_REKOD_LOG_MASUK : PILIH_REKOD;
  const { data, error, count } = await tanyaRekod(pilih, { count: 'exact' }, (q) => {
    q = idRekodPautan() ? q.eq('id', idRekodPautan()) : terapPenapis(q, true);
    return q
      .order('tarikh', { ascending: false })
      .order('masa', { ascending: false, nullsFirst: false })
      .order('dicipta_pada', { ascending: false })
      .range(dari, dari + SAIZ_HALAMAN - 1);
  }, pilihJadual);
  if (nombor !== nomborMuat) return;
  setSibuk(btnLagi, false);
  senarai.removeAttribute('aria-busy');

  if (error) {
    keadaan.rekod = [];
    senarai.innerHTML = `<div class="kad kosong"><h3>Rekod tidak dapat dimuatkan</h3><p>${esc(mesejRalat(error))}</p></div>`;
    $('#rekodKosong').hidden = true;
    btnLagi.hidden = true;
    $('#infoRekod').textContent = '';
    return;
  }
  // Pautan ke rekod yang tiada lagi (cth. telah dipadam, atau ikon skrin utama yang disimpan semasa membuka
  // pautan sekolah): jangan biarkan pengguna tersekat; kembali ke senarai penuh.
  if (idRekodPautan() && !tambah && !(data || []).length) {
    toast('Rekod dalam pautan ini tidak lagi wujud. Memaparkan semua rekod.', 'amaran', 6000);
    await lihatSemuaRekod();
    return;
  }
  const baru = (data || []).map((r) => ({
    ...r,
    lampiran: [...(r.lampiran || [])].sort((a, b) => String(a.dicipta_pada).localeCompare(String(b.dicipta_pada))),
  }));
  await sediakanUrlGambar(baru.flatMap((r) => r.lampiran.map((l) => l.laluan)));
  if (nombor !== nomborMuat) return;
  keadaan.rekod = tambah ? [...keadaan.rekod, ...baru] : baru;
  keadaan.jumlah = count ?? keadaan.rekod.length;
  paparRekod();
}

let masaMuatSemula = 0;
async function muatSemula() {
  masaMuatSemula = Date.now();
  await Promise.all([muatStatistik(), muatRekod(), muatRekodSaya()]);
}

/**
 * Segarkan data apabila tab kembali aktif (cth. PPD menutup/membuka rekod dalam tab lain),
 * supaya butang, pilihan rekod dan status sentiasa terkini. Tidak mengganggu borang yang sedang diisi.
 */
function segarApabilaKembali() {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (Date.now() - masaMuatSemula < 5000) return;
    if (borang?.ubah || borang?.menyimpan || borang?.memproses) return;
    muatSemula();
  });
}

/** Sekolah: senarai rekod lawatan sekolah sendiri untuk dipilih dalam borang. */
async function muatRekodSaya() {
  const id = sekolahSaya();
  if (!id) return;
  const { data, error } = await sb.from('rekod_lawatan').select(PILIH_REKOD_LOG_MASUK)
    .eq('sekolah_id', id)
    .order('tarikh', { ascending: false })
    .range(0, 199);
  if (error) {
    console.warn('Rekod sekolah tidak dapat dimuatkan:', error);
    return;
  }
  // Rekod yang telah ditutup oleh PPD tidak lagi boleh dikemas kini oleh sekolah.
  const semua = data || [];
  keadaan.rekodSayaDitutup = semua.filter((r) => r.status === 'Ditutup').length;
  keadaan.rekodSayaTiadaTindakan = semua.filter((r) => r.tindakan_tidak_diperlukan).length;
  // Rekod yang belum diberi maklumbalas dipaparkan dahulu.
  keadaan.rekodSaya = semua.filter((r) => r.status !== 'Ditutup' && !r.tindakan_tidak_diperlukan)
    .sort((a, b) => Number(Boolean(a.maklumbalas)) - Number(Boolean(b.maklumbalas)));
  $('#pilihRekodSekolah').innerHTML = '<option value="">— Pilih rekod lawatan —</option>' + keadaan.rekodSaya.map((r) => `<option value="${esc(r.id)}">${esc(formatTarikh(r.tarikh))} · ${esc(r.nama_pegawai)} · ${esc(r.maklumbalas ? labelStatus(r.status) : 'Menunggu maklumbalas')}</option>`).join('');
  if (!borang) paparPanelBorang();
}

async function sediakanUrlGambar(laluan) {
  const kini = Date.now();
  const perlu = [...new Set(laluan)].filter((l) => {
    const c = keadaan.urlGambar.get(l);
    return !c || c.tamat - kini < 5 * 60 * 1000;
  });
  for (let i = 0; i < perlu.length; i += 100) {
    const { data, error } = await sb.storage.from(BALDI).createSignedUrls(perlu.slice(i, i + 100), TEMPOH_URL_SAAT);
    if (error) {
      console.warn('URL gambar gagal dijana:', error);
      continue;
    }
    for (const d of data || []) {
      if (d.signedUrl && !d.error) keadaan.urlGambar.set(d.path, { url: d.signedUrl, tamat: kini + TEMPOH_URL_SAAT * 1000 });
    }
  }
}

const urlGambar = (laluan) => keadaan.urlGambar.get(laluan)?.url || '';

function htmlGaleri(lampiran, label, namaSek) {
  if (!lampiran.length) return '';
  return `<p class="galeri-label">${esc(label)} (${lampiran.length})</p><div class="galeri">${lampiran.map((l, i) => {
    const url = urlGambar(l.laluan);
    const kapsyen = `${label} #${i + 1} — ${namaSek}`;
    return url
      ? `<button type="button" class="gambar-kecil" data-tindakan="gambar" data-url="${esc(url)}" data-kapsyen="${esc(kapsyen)}"><img src="${esc(url)}" alt="${esc(kapsyen)}" loading="lazy"></button>`
      : '<span class="gambar-kecil" title="Gambar tidak dapat dimuatkan"></span>';
  }).join('')}</div>`;
}

/**
 * Kandungan rekod (dapatan, maklumbalas, gambar) hanya dihantar oleh pangkalan data kepada
 * pentadbir dan sekolah berkenaan (public.rekod_paparan). Dapatan sentiasa diisi, jadi
 * dapatan kosong bermaksud kandungan disembunyikan.
 */
const kandunganSulit = (r) => r.dapatan == null;

/** Kotak kabur sebagai ganti kandungan sulit. Teks di bawah kabur hanyalah hiasan, bukan kandungan sebenar. */
function htmlSulit() {
  return `<div class="sulit">
      <div class="sulit-kabur" aria-hidden="true">Maklumat lawatan ini hanya boleh dibaca oleh pegawai PPD dan pihak sekolah yang berkenaan sahaja.</div>
      <p class="sulit-nota">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>
        <span>Sulit · hanya untuk pegawai PPD dan sekolah berkenaan</span>
      </p>
    </div>`;
}

function htmlIsiSekarang(r) {
  if (r.tindakan_tidak_diperlukan) return '';
  if (!keadaan.profil && idRekodPautan()) {
    const tindakan = r.maklumbalas || r.maklumbalas_pada ? 'kemaskini maklumbalas' : 'isi maklumbalas';
    return `<button type="button" class="btn-pautan" data-tindakan="log-masuk">Log masuk untuk ${tindakan}</button>`;
  }
  if (r.maklumbalas || r.maklumbalas_pada) return '';
  if (!keadaan.profil) return '<button type="button" class="btn-pautan" data-tindakan="log-masuk">Isi sekarang</button>';
  if (!admin() && bolehUrus(r)) return `<button type="button" class="btn-pautan" data-tindakan="edit" data-id="${esc(r.id)}">Isi sekarang</button>`;
  return '';
}

function paparRekod() {
  const senarai = $('#senaraiRekod');
  const ada = keadaan.rekod.length > 0;
  const pautanLangsung = Boolean(idRekodPautan());
  $('#statistikUtama').hidden = pautanLangsung;
  $('#barAlatRekod').hidden = pautanLangsung;
  $('#rekodKosong').hidden = ada;
  if (!ada) {
    const adaPenapis = keadaan.penapis.carian || keadaan.penapis.status !== 'SEMUA';
    $('#rekodKosongTeks').textContent = adaPenapis
      ? 'Tiada rekod lawatan yang sepadan dengan carian atau penapis semasa.'
      : (idRekodPautan() ? 'Laporan ini tidak dijumpai atau pautan tidak lagi sah.' : (admin() ? 'Belum ada rekod lawatan. Isi borang di sebelah kiri untuk merekod lawatan pertama.' : 'Belum ada rekod lawatan.'));
  }

  $('#maklumatPautanSekolah').hidden = !idRekodPautan();
  const pautanInfo = $('#maklumatPautanTeks');
  const rekodPautan = idRekodPautan() ? keadaan.rekod.find((r) => r.id === idRekodPautan()) : null;
  if (idRekodPautan()) {
    if (!rekodPautan) pautanInfo.textContent = 'Pautan ini tidak sepadan dengan rekod lawatan yang boleh dipaparkan.';
    else if (rekodPautan.tindakan_tidak_diperlukan) pautanInfo.textContent = `PPD telah menetapkan bahawa sekolah ${namaSekolah(rekodPautan.sekolah_id) || 'ini'} tidak perlu menghantar maklumbalas atau membuat tindakan bagi lawatan ini.`;
    else if (!keadaan.profil) pautanInfo.textContent = `Laporan untuk ${namaSekolah(rekodPautan.sekolah_id) || 'sekolah ini'}. Log masuk menggunakan akaun sekolah berdaftar untuk mengisi maklumbalas dan tindakan.`;
    else if (!admin() && sekolahSaya() !== rekodPautan.sekolah_id) pautanInfo.textContent = `Laporan ini untuk ${namaSekolah(rekodPautan.sekolah_id) || 'sekolah lain'}. Log masuk dengan akaun sekolah tersebut untuk mengisi maklumbalas dan tindakan.`;
    else pautanInfo.textContent = 'Pautan ini membuka rekod lawatan sekolah yang dipilih sahaja.';
  }

  senarai.innerHTML = keadaan.rekod.map((r) => {
    const namaSek = namaSekolah(r.sekolah_id) || '—';
    const kod = kodSekolah(r.sekolah_id);
    const sulit = kandunganSulit(r);
    const dapatan = r.lampiran.filter((l) => l.jenis === 'dapatan');
    const bukti = r.lampiran.filter((l) => l.jenis === 'maklumbalas');
    const masa = formatMasa(r.masa);
    const sedangDiedit = borang?.rekod?.id === r.id;
    let butangUrus = '';
    if (admin()) {
      butangUrus = `<button type="button" class="btn btn-utama btn-kecil" data-tindakan="edit" data-id="${esc(r.id)}">${r.tindakan_tidak_diperlukan ? 'Kemaskini Rekod' : 'Kemaskini / Isi Sekolah'}</button>`;
      if (!r.tindakan_tidak_diperlukan) {
        // Sentiasa ada satu butang PPD: "Sahkan & Tutup" atau "Buka Semula".
        butangUrus += r.status === 'Ditutup'
          ? `<button type="button" class="btn btn-garis btn-kecil" data-tindakan="buka" data-id="${esc(r.id)}">Buka Semula</button>`
          : `<button type="button" class="btn ${r.status === 'Selesai' ? 'btn-hijau' : 'btn-garis-hijau'} btn-kecil" data-tindakan="tutup" data-id="${esc(r.id)}">Sahkan &amp; Tutup</button>`;
      }
    } else if (r.tindakan_tidak_diperlukan && sekolahSaya() === r.sekolah_id) {
      butangUrus = '<span class="nota-ditutup nota-tidak-perlu">Tidak Perlu Maklumbalas</span>';
    } else if (sekolahSaya() && sekolahSaya() === r.sekolah_id && r.status === 'Ditutup') {
      butangUrus = '<span class="nota-ditutup">Disahkan &amp; ditutup oleh PPD · tidak boleh diubah</span>';
    } else if (bolehUrus(r)) {
      butangUrus = `<button type="button" class="btn btn-emas btn-kecil" data-tindakan="edit" data-id="${esc(r.id)}">${r.maklumbalas ? 'Kemaskini maklumbalas' : 'Isi maklumbalas'}</button>`;
    }
    return `
      <article class="kad rekod${sedangDiedit ? ' sedang-diedit' : ''}" data-rekod="${esc(r.id)}">
        <div class="rekod-kepala">
          <div>
            <p class="rekod-meta">${esc(formatTarikh(r.tarikh))}${masa ? ` · ${esc(masa)}` : ''}${kod ? ` · ${esc(kod)}` : ''}</p>
            <h3>${esc(namaSek)}</h3>
          </div>
          <span class="lencana ${kelasStatusRekod(r)}">${esc(labelStatusRekod(r))}</span>
        </div>
        <div class="rekod-badan">
          <div class="pegawai">
            <div><small>Pegawai Lawatan PPD</small><strong>${esc(r.nama_pegawai)}</strong></div>
            <span class="tag">${esc(r.jawatan)}</span>
          </div>
          <div class="blok-teks">
            <h4>Dapatan &amp; teguran pegawai</h4>
            ${sulit ? htmlSulit() : `<div class="teks">${esc(r.dapatan)}</div>`}
            ${htmlGaleri(dapatan, 'Gambar dapatan', namaSek)}
          </div>
          <div class="blok-teks b">
            <h4>Maklumbalas &amp; tindakan sekolah</h4>
            ${r.maklumbalas
              ? `<div class="teks">${esc(r.maklumbalas)}</div>`
              : r.tindakan_tidak_diperlukan
                ? '<div class="teks-kosong teks-tidak-perlu"><span>Maklumbalas dan tindakan sekolah tidak diperlukan.</span></div>'
                : sulit && r.maklumbalas_pada
                  ? `${htmlSulit()}${htmlIsiSekarang(r)}`
                  : `<div class="teks-kosong"><span>Belum ada maklumbalas daripada sekolah.</span>${htmlIsiSekarang(r)}</div>`}
            ${htmlGaleri(bukti, 'Gambar bukti sekolah', namaSek)}
          </div>
        </div>
        <div class="rekod-kaki">
          ${butangUrus}
          ${admin() ? `<button type="button" class="btn btn-garis btn-kecil btn-kongsi" data-tindakan="kongsi" data-id="${esc(r.id)}" title="Salin pautan untuk sekolah ini" aria-label="Salin pautan laporan untuk ${esc(namaSek)}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 10.7 6.8-4.4M8.6 13.3l6.8 4.4"/></svg>
          </button>` : ''}
          ${sulit ? '' : `<button type="button" class="btn btn-garis btn-kecil" data-tindakan="cetak" data-id="${esc(r.id)}">Cetak Laporan</button>`}
          <span class="cap-masa kanan">${r.ditutup_pada ? `Disahkan PPD: ${esc(formatCapMasa(r.ditutup_pada))}` : (r.maklumbalas_pada ? `Maklumbalas: ${esc(formatCapMasa(r.maklumbalas_pada))}` : `Direkod: ${esc(formatCapMasa(r.dicipta_pada))}`)}</span>
          ${admin() ? `<button type="button" class="btn btn-bahaya-garis btn-kecil" data-tindakan="padam" data-id="${esc(r.id)}">Padam</button>` : ''}
        </div>
      </article>`;
  }).join('');

  $('#btnLagi').hidden = keadaan.rekod.length >= keadaan.jumlah;
  $('#infoRekod').textContent = keadaan.jumlah ? `Memaparkan ${keadaan.rekod.length} daripada ${keadaan.jumlah} rekod` : '';
}

function klikSenaraiRekod(e) {
  const b = e.target.closest('[data-tindakan]');
  if (!b) return;
  const t = b.dataset.tindakan;
  if (t === 'gambar') {
    bukaGambar(b.dataset.url, b.dataset.kapsyen);
    return;
  }
  if (t === 'log-masuk') {
    $('#btnBukaLogMasuk').click();
    return;
  }
  const rekod = keadaan.rekod.find((r) => r.id === b.dataset.id);
  if (!rekod) return;
  if (t === 'kongsi') {
    salinPautanRekod(rekod.id);
    return;
  }
  if (t === 'edit') editRekod(rekod);
  if (t === 'cetak') cetakRekod(rekod, b);
  if (t === 'padam') padamRekod(rekod);
  if (t === 'tutup') tukarStatusPpd(rekod, 'Ditutup', b);
  if (t === 'buka') tukarStatusPpd(rekod, 'Dalam Tindakan', b);
}

/** Admin PPD mengesahkan & menutup tiket, atau membuka semula untuk tindakan lanjut sekolah. */
async function tukarStatusPpd(rekod, status, butang) {
  if (!admin()) return;
  const sekolah = namaSekolah(rekod.sekolah_id) || 'sekolah';
  const tutup = status === 'Ditutup';
  const belumSelesai = rekod.status !== 'Selesai'
    ? ` Perhatian: sekolah belum melaporkan tindakan selesai (status semasa: ${labelStatus(rekod.status)}).` : '';
  const ya = await sahkan(tutup ? {
    tajuk: 'Sahkan & tutup rekod ini?',
    mesej: `Anda mengesahkan bahawa tindakan ${sekolah} bagi lawatan pada ${formatTarikh(rekod.tarikh)} telah selesai. Rekod akan ditutup dan sekolah tidak lagi boleh mengubah maklumbalas atau gambar bukti.${belumSelesai}`,
    teksYa: 'Ya, sahkan & tutup',
    bahaya: false,
  } : {
    tajuk: 'Buka semula rekod ini?',
    mesej: `Rekod lawatan ke ${sekolah} pada ${formatTarikh(rekod.tarikh)} akan dibuka semula dengan status "Dalam Tindakan" supaya sekolah boleh mengemas kini tindakan.`,
    teksYa: 'Ya, buka semula',
    bahaya: false,
  });
  if (!ya) return;
  setSibuk(butang, true);
  const { data, error } = await sb.from('rekod_lawatan').update({ status }).eq('id', rekod.id).select('id');
  setSibuk(butang, false);
  if (error || !data?.length) {
    toast(error ? mesejRalat(error) : 'Rekod tidak dijumpai.', 'ralat');
    return;
  }
  if (borang?.rekod?.id === rekod.id) tetapBorang(null);
  toast(tutup ? 'Rekod disahkan dan ditutup.' : 'Rekod dibuka semula.', 'berjaya');
  // Jika penapis status semasa akan menyembunyikan rekod ini, tunjuk semua rekod supaya ia kekal kelihatan.
  if (keadaan.penapis.status !== 'SEMUA' && keadaan.penapis.status !== status) tandaPenapisStatus('SEMUA');
  await muatSemula();
}

function tandaPenapisStatus(status) {
  keadaan.penapis.status = status;
  $('#penapisStatus').value = status;
  $$('.stat').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.status === status)));
}

function tetapStatus(status) {
  tandaPenapisStatus(status);
  muatSemula();
}

function tetapSekolah(sekolahId) {
  keadaan.penapis.sekolahId = sekolahId;
  muatSemula();
}

function bukaGambar(url, kapsyen) {
  if (!url) return;
  $('#gambarBesar').src = url;
  $('#gambarBesar').alt = kapsyen || 'Gambar lampiran';
  $('#kapsyenGambar').textContent = kapsyen || '';
  $('#dialogGambar').showModal();
}

// =====================================================================
// Borang kiri (cipta / kemaskini / maklumbalas sekolah)
// =====================================================================

/** Pegawai PPD memilih "Tidak Perlu Maklumbalas" dalam Bahagian A. Sentiasa false bagi sekolah. */
const tidakPerluDipilih = () => Boolean(admin() && borang && $('#maklumbalasTidakPerlu').checked);

/** Bahagian B hanya dipaparkan jika maklumbalas sekolah diperlukan. */
function paparBahagianB() {
  $('#bahagianB').hidden = tidakPerluDipilih();
}

/** Paparan panel borang mengikut peranan dan mod semasa. */
function paparPanelBorang() {
  const mod = borang?.mod || (keadaan.profil ? 'tunggu' : 'awam');
  const kunci = $('#kunciBorang');
  const tunjukKunci = mod === 'awam' || mod === 'tunggu';
  kunci.hidden = !tunjukKunci;
  kunci.classList.toggle('kunci-masuk', mod === 'tunggu');
  $('#btnKunciLogMasuk').hidden = mod !== 'awam';
  if (mod === 'awam') {
    $('#kunciTajuk').textContent = 'Log masuk untuk mengisi borang';
    $('#kunciTeks').textContent = 'Senarai rekod lawatan boleh dilihat oleh orang awam, tetapi dapatan, gambar dan maklumbalas adalah sulit. Log masuk sebagai pegawai PPD atau sekolah yang dilawati untuk membaca dan mengisi maklumbalas.';
  } else if (mod === 'tunggu') {
    const nama = keadaan.profil.sekolah?.nama || 'sekolah anda';
    const menunggu = keadaan.rekodSaya.filter((r) => !r.maklumbalas).length;
    $('#kunciTajuk').textContent = `Anda log masuk sebagai ${nama}`;
    if (keadaan.rekodSaya.length) {
      $('#kunciTeks').textContent = `${menunggu ? `${menunggu} rekod lawatan menunggu maklumbalas anda.` : 'Semua rekod lawatan telah diberi maklumbalas.'} Pilih rekod di bawah (atau klik "Isi maklumbalas" pada rekod dalam senarai) untuk mengisi Bahagian B. Pilih "Selesai" apabila tindakan lengkap untuk dihantar kepada PPD bagi pengesahan.`;
    } else if (keadaan.rekodSayaTiadaTindakan) {
      $('#kunciTeks').textContent = `PPD menetapkan bahawa sekolah ${nama} tidak perlu membuat tindakan atau menghantar maklumbalas bagi rekod yang ditandakan.`;
    } else if (keadaan.rekodSayaDitutup) {
      $('#kunciTeks').textContent = `Semua rekod lawatan ${nama} telah disahkan dan ditutup oleh PPD. Tiada maklumbalas yang perlu diisi buat masa ini.`;
    } else {
      $('#kunciTeks').textContent = `Belum ada rekod lawatan untuk ${nama}. Borang maklumbalas (Bahagian B) akan dibuka selepas pegawai PPD merekod lawatan ke sekolah anda.`;
    }
  }
  $('#pilihRekodBalut').hidden = !(mod === 'tunggu' && keadaan.rekodSaya.length);

  $('#borangSemua').disabled = tunjukKunci;
  // Bahagian A (dapatan pegawai) hanya untuk Admin PPD; sekolah & orang awam hanya melihat Bahagian B.
  $('#bahagianA').hidden = !admin();
  $('#bahagianA').disabled = !admin();
  paparBahagianB();
  const rujukan = $('#rujukanRekod');
  rujukan.hidden = mod !== 'sekolah';
  if (mod === 'sekolah') {
    const r = borang.rekod;
    rujukan.textContent = `Maklumbalas untuk lawatan ke ${namaSekolah(r.sekolah_id) || 'sekolah'} pada ${formatTarikh(r.tarikh)}${r.masa ? `, ${formatMasa(r.masa)}` : ''} (${r.nama_pegawai}).`;
  }
  $('[data-boleh-tambah="maklumbalas"]').hidden = tunjukKunci;
  $('#wajibMaklumbalas').hidden = mod !== 'sekolah';
  $('#fMaklumbalas').required = mod === 'sekolah';
  // Sekolah hanya memilih "Dalam Tindakan" atau "Selesai". PPD menutup rekod melalui butang "Sahkan & Tutup".
  const opsMenunggu = $('#fStatus').querySelector('option[value="Menunggu Maklumbalas"]');
  opsMenunggu.hidden = mod === 'sekolah';
  opsMenunggu.disabled = mod === 'sekolah';

  $('#tajukBorang').textContent = {
    awam: 'Borang Maklumbalas Sekolah',
    tunggu: 'Maklumbalas Sekolah',
    'admin-baru': 'Borang Rekod Lawatan Baru',
    'admin-edit': 'Kemaskini / Isi Maklumbalas',
    sekolah: borang?.rekod?.maklumbalas ? 'Kemaskini Maklumbalas Sekolah' : 'Isi Maklumbalas Sekolah',
  }[mod];
  $('#kepalaBorang').classList.toggle('emas', mod === 'admin-edit' || mod === 'sekolah');
  $('#btnBatalEdit').hidden = !(mod === 'admin-edit' || mod === 'sekolah');
  $('#btnSimpanRekod').textContent = mod === 'sekolah' ? 'Hantar Maklumbalas' : (mod === 'admin-edit' ? 'Kemaskini Rekod' : 'Simpan Rekod');
  $$('#senaraiRekod .rekod').forEach((a) => a.classList.toggle('sedang-diedit', a.dataset.rekod === borang?.rekod?.id));
}

function isiPilihanSekolah(dipilih, mod) {
  const pilihan = keadaan.sekolah.filter((s) => s.aktif !== false || s.id === dipilih);
  $('#fSekolah').innerHTML = (mod === 'admin-baru' || mod === 'awam' || mod === 'tunggu' ? '<option value="">— Pilih sekolah —</option>' : '')
    + pilihan.map((s) => `<option value="${esc(s.id)}">${esc(s.nama)}${s.aktif === false ? ' (tidak aktif)' : ''}</option>`).join('');
  $('#fSekolah').value = dipilih || '';
}

/**
 * Tetapkan borang kepada rekod (atau kosong). Tiada semakan perubahan.
 * Borang kosong menutup pop-up borang melainkan `kekal` (cth. butang "Kosongkan" oleh admin).
 */
function tetapBorang(rekod, { kekal = false } = {}) {
  if (borang) for (const j of ['dapatan', 'maklumbalas']) borang.baru[j].forEach((g) => URL.revokeObjectURL(g.url));

  let mod;
  if (admin()) mod = rekod ? 'admin-edit' : 'admin-baru';
  else if (rekod && bolehUrus(rekod)) mod = 'sekolah';
  else mod = null;

  const lampiran = rekod?.lampiran || [];
  borang = mod ? {
    mod,
    rekod,
    sedia: {
      dapatan: lampiran.filter((l) => l.jenis === 'dapatan'),
      maklumbalas: lampiran.filter((l) => l.jenis === 'maklumbalas'),
    },
    buang: new Set(),
    baru: { dapatan: [], maklumbalas: [] },
    memproses: 0,
    menyimpan: false,
    ubah: false,
  } : null;

  paparMesej($('#mesejRekod'), '');
  isiPilihanSekolah(rekod?.sekolah_id || '', mod || (keadaan.profil ? 'tunggu' : 'awam'));
  $('#fTarikh').value = rekod?.tarikh || tarikhHariIni();
  tetapMasaBorang(rekod ? formatMasa(rekod.masa) : masaSekarang(5));
  $('#fPegawai').value = rekod?.nama_pegawai || '';
  $('#fJawatan').value = rekod?.jawatan || '';
  $('#fDapatan').value = rekod?.dapatan || '';
  $('#fMaklumbalas').value = rekod?.maklumbalas || '';
  $('#maklumbalasPerlu').checked = !rekod?.tindakan_tidak_diperlukan;
  $('#maklumbalasTidakPerlu').checked = Boolean(rekod?.tindakan_tidak_diperlukan);
  let status = rekod?.status || 'Menunggu Maklumbalas';
  // Rekod "Ditutup" dipaparkan sebagai "Selesai" dalam Bahagian B; penutupan dikekalkan semasa simpan.
  if (status === 'Ditutup') status = 'Selesai';
  if (mod === 'sekolah' && status === 'Menunggu Maklumbalas') status = 'Dalam Tindakan';
  $('#fStatus').value = status;
  $('#btnSimpanRekod').disabled = false;

  paparPanelBorang();
  paparGaleriBorang('dapatan');
  paparGaleriBorang('maklumbalas');
  if (!rekod && !kekal) tutupDialogBorang();
}

async function bolehTinggalkanBorang() {
  if (!borang?.ubah) return true;
  if (borang.menyimpan) return false;
  return sahkan({
    tajuk: 'Buang perubahan?',
    mesej: 'Perubahan dalam borang yang belum disimpan akan hilang.',
    teksYa: 'Buang perubahan',
  });
}

async function editRekod(rekod) {
  if (!bolehUrus(rekod)) return;
  if (borang?.rekod?.id === rekod.id) {
    bukaDialogBorang();
    return;
  }
  if (!(await bolehTinggalkanBorang())) return;
  tetapBorang(rekod);
  bukaDialogBorang();
  (borang?.mod === 'sekolah' ? $('#fMaklumbalas') : $('#fDapatan')).focus({ preventScroll: true });
}

/** Butang "Kosongkan": admin kekal dalam pop-up dengan borang baharu; sekolah menutup borang. */
async function kosongkanBorang() {
  if (!(await bolehTinggalkanBorang())) return;
  tetapBorang(null, { kekal: admin() });
}

/** Batal / tutup pop-up borang (dengan pengesahan jika ada perubahan belum disimpan). */
async function batalBorang() {
  if (!(await bolehTinggalkanBorang())) return;
  tetapBorang(null);
}

function bukaDialogBorang() {
  const d = $('#dialogBorang');
  if (!d.open) d.showModal();
  d.scrollTop = 0;
}

function tutupDialogBorang() {
  const d = $('#dialogBorang');
  if (d.open) d.close();
}

function bolehBuangSedia(l) {
  if (admin()) return true;
  return l.jenis === 'maklumbalas' && l.dimuat_naik_oleh === keadaan.profil?.id;
}

function bilanganGambar(jenis) {
  return borang.sedia[jenis].filter((l) => !borang.buang.has(l.id)).length + borang.baru[jenis].length;
}

function paparGaleriBorang(jenis) {
  const galeri = jenis === 'dapatan' ? $('#galeriDapatan') : $('#galeriMaklumbalas');
  if (!borang) {
    galeri.innerHTML = '';
    return;
  }
  const label = jenis === 'dapatan' ? 'Gambar dapatan' : 'Gambar bukti sekolah';
  const boleh = jenis === 'maklumbalas' || borang.mod !== 'sekolah';
  const sedia = borang.sedia[jenis].filter((l) => !borang.buang.has(l.id));
  const html = [
    ...sedia.map((l, i) => {
      const url = urlGambar(l.laluan);
      const buang = boleh && bolehBuangSedia(l)
        ? `<button type="button" class="buang" data-buang-sedia="${esc(l.id)}" aria-label="Buang gambar">×</button>` : '';
      return `<div class="gambar-kecil">${url ? `<img src="${esc(url)}" alt="${esc(`${label} #${i + 1}`)}" data-url="${esc(url)}" data-kapsyen="${esc(`${label} #${i + 1}`)}">` : ''}${buang}</div>`;
    }),
    ...borang.baru[jenis].map((g) => `<div class="gambar-kecil baru" title="Gambar baharu (belum disimpan)"><img src="${esc(g.url)}" alt="Gambar baharu" data-url="${esc(g.url)}" data-kapsyen="Gambar baharu (belum disimpan)"><button type="button" class="buang" data-buang-baru="${esc(g.kunci)}" data-jenis="${jenis}" aria-label="Buang gambar">×</button></div>`),
  ];
  galeri.innerHTML = html.join('');
}

function klikGaleriBorang(e) {
  if (!borang) return;
  const sedia = e.target.closest('[data-buang-sedia]');
  if (sedia) {
    const l = [...borang.sedia.dapatan, ...borang.sedia.maklumbalas].find((x) => x.id === sedia.dataset.buangSedia);
    if (l && bolehBuangSedia(l)) {
      borang.buang.add(l.id);
      borang.ubah = true;
      paparGaleriBorang(l.jenis);
    }
    return;
  }
  const baru = e.target.closest('[data-buang-baru]');
  if (baru) {
    const jenis = baru.dataset.jenis;
    const i = borang.baru[jenis].findIndex((g) => g.kunci === baru.dataset.buangBaru);
    if (i >= 0) {
      URL.revokeObjectURL(borang.baru[jenis][i].url);
      borang.baru[jenis].splice(i, 1);
      paparGaleriBorang(jenis);
    }
    return;
  }
  const img = e.target.closest('img[data-url]');
  if (img) bukaGambar(img.dataset.url, img.dataset.kapsyen);
}

async function tambahGambar(input, jenis) {
  const fail = Array.from(input.files || []);
  input.value = '';
  if (!borang || !fail.length) return;
  if (jenis === 'dapatan' && !admin()) return;

  const milik = borang;
  milik.memproses += 1;
  $('#btnSimpanRekod').disabled = true;
  let ditolak = 0;
  try {
    for (const f of fail) {
      if (bilanganGambar(jenis) >= MAKS_GAMBAR) {
        toast(`Had maksimum ${MAKS_GAMBAR} gambar bagi bahagian ini telah dicapai.`, 'amaran');
        break;
      }
      try {
        const blob = await mampatGambar(f);
        if (borang !== milik) return;
        milik.baru[jenis].push({ kunci: crypto.randomUUID(), blob, url: URL.createObjectURL(blob) });
        milik.ubah = true;
      } catch (err) {
        console.warn(err);
        ditolak += 1;
      }
    }
  } finally {
    milik.memproses -= 1;
    if (borang === milik) {
      if (milik.memproses === 0 && !milik.menyimpan) $('#btnSimpanRekod').disabled = false;
      paparGaleriBorang(jenis);
    }
  }
  if (ditolak) toast(`${ditolak} fail tidak dapat diproses (bukan gambar atau format tidak disokong).`, 'amaran');
}

/** Label jam gaya tempatan: 0 -> '12 tengah malam', 8 -> '8 pagi', 14 -> '2 petang'. */
function labelJam(j) {
  const h = j % 12 || 12;
  const waktu = j < 1 ? 'tengah malam' : j < 12 ? 'pagi' : j < 13 ? 'tengah hari' : j < 19 ? 'petang' : 'malam';
  return `${h} ${waktu}`;
}

function sediakanPilihanMasa() {
  const jam = $('#fMasaJam');
  jam.innerHTML = '<option value="">— Jam —</option>'
    + Array.from({ length: 24 }, (_, j) => `<option value="${String(j).padStart(2, '0')}">${labelJam(j)}</option>`).join('');
  const minit = $('#fMasaMinit');
  minit.innerHTML = Array.from({ length: 12 }, (_, i) => {
    const m = String(i * 5).padStart(2, '0');
    return `<option value="${m}">${m} minit</option>`;
  }).join('');
  jam.addEventListener('change', () => { minit.disabled = !jam.value; });
}

/** Tetapkan pilihan masa daripada 'HH:MM' (kosong = tiada masa). */
function tetapMasaBorang(hhmm) {
  const [j, m] = /^\d{2}:\d{2}$/.test(hhmm || '') ? hhmm.split(':') : ['', '00'];
  const minit = $('#fMasaMinit');
  // Rekod lama mungkin menyimpan minit bukan gandaan 5: tambah pilihan itu supaya nilai asal kekal.
  if (!minit.querySelector(`option[value="${m}"]`)) {
    const o = document.createElement('option');
    o.value = m;
    o.textContent = `${m} minit`;
    minit.insertBefore(o, [...minit.options].find((x) => x.value > m) || null);
  }
  $('#fMasaJam').value = j;
  minit.value = m;
  minit.disabled = !j;
}

function nilaiMasaBorang() {
  const j = $('#fMasaJam').value;
  return j ? `${j}:${$('#fMasaMinit').value || '00'}` : null;
}

function nilaiBorangRekod() {
  const tidakPerlu = tidakPerluDipilih();
  return {
    sekolah_id: $('#fSekolah').value,
    tarikh: $('#fTarikh').value,
    masa: nilaiMasaBorang(),
    nama_pegawai: $('#fPegawai').value.trim(),
    jawatan: $('#fJawatan').value.trim(),
    dapatan: $('#fDapatan').value.trim(),
    // Bahagian B disembunyikan apabila maklumbalas tidak diperlukan: kekalkan nilai asal rekod.
    maklumbalas: tidakPerlu ? borang.rekod?.maklumbalas || null : $('#fMaklumbalas').value.trim() || null,
    tindakan_tidak_diperlukan: tidakPerlu,
    // Kemaskini oleh PPD pada rekod yang telah ditutup kekal "Ditutup" melainkan status Bahagian B ditukar.
    status: tidakPerlu ? borang.rekod?.status || 'Menunggu Maklumbalas' : borang?.mod !== 'sekolah' && borang?.rekod?.status === 'Ditutup' && $('#fStatus').value === 'Selesai'
      ? 'Ditutup' : $('#fStatus').value,
  };
}

function sahkanBorangRekod(n) {
  if (borang.mod !== 'sekolah') {
    if (!n.sekolah_id) return ['Sila pilih sekolah.', '#fSekolah'];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(n.tarikh)) return ['Sila masukkan tarikh lawatan yang sah.', '#fTarikh'];
    if (n.nama_pegawai.length < 2) return ['Sila isi nama pegawai lawatan.', '#fPegawai'];
    if (n.jawatan.length < 2) return ['Sila isi jawatan pegawai.', '#fJawatan'];
    if (!n.dapatan) return ['Sila isi dapatan dan teguran lawatan.', '#fDapatan'];
    if (!STATUS.includes(n.status)) return ['Status tidak sah.', '#fStatus'];
  } else {
    if (!n.maklumbalas) return ['Sila isi maklumbalas dan tindakan sekolah.', '#fMaklumbalas'];
    if (!['Dalam Tindakan', 'Selesai'].includes(n.status)) return ['Sila pilih status tindakan.', '#fStatus'];
  }
  return null;
}

async function simpanRekod(e) {
  e.preventDefault();
  if (!borang || borang.menyimpan || borang.memproses) return;
  paparMesej($('#mesejRekod'), '');
  const n = nilaiBorangRekod();
  const masalah = sahkanBorangRekod(n);
  if (masalah) {
    paparMesej($('#mesejRekod'), masalah[0], 'ralat');
    $(masalah[1]).focus();
    return;
  }

  const btn = $('#btnSimpanRekod');
  borang.menyimpan = true;
  setSibuk(btn, true, 'Menyimpan…');
  let id = borang.rekod?.id;
  try {
    if (borang.mod === 'admin-baru') {
      const { data, error } = await sb.from('rekod_lawatan').insert(n).select('id').single();
      if (error) throw error;
      id = data.id;
    } else if (borang.mod === 'admin-edit') {
      const { data, error } = await sb.from('rekod_lawatan').update(n).eq('id', id).select('id');
      if (error) throw error;
      if (!data.length) throw Object.assign(new Error('Rekod tidak dijumpai.'), { code: 'PGRST116' });
    } else {
      const { error } = await sb.rpc('hantar_maklumbalas', { p_rekod_id: id, p_maklumbalas: n.maklumbalas, p_status: n.status });
      if (error) throw error;
    }
  } catch (err) {
    borang.menyimpan = false;
    setSibuk(btn, false);
    const tidakPerlu = /tidak memerlukan maklumbalas/.test(err?.message || '');
    if (tidakPerlu || /ditutup oleh PPD/.test(err?.message || '')) {
      // PPD telah menutup rekod ini (atau menetapkan "Tidak Perlu Maklumbalas") sejak borang dibuka: tutup borang dan segarkan paparan.
      borang.ubah = false;
      tetapBorang(null);
      toast(tidakPerlu
        ? 'PPD telah menetapkan bahawa rekod ini tidak perlu maklumbalas sekolah.'
        : 'Rekod ini telah disahkan dan ditutup oleh PPD. Maklumbalas tidak boleh diubah lagi.', 'amaran', 7000);
      await muatSemula();
      return;
    }
    paparMesej($('#mesejRekod'), mesejRalat(err, 'Rekod gagal disimpan. Sila cuba lagi.'), 'ralat');
    return;
  }

  const gagal = await prosesGambar(id, (siap, jumlah) => {
    btn.textContent = `Memuat naik gambar ${siap}/${jumlah}…`;
  });
  const mod = borang.mod;
  setSibuk(btn, false);
  borang.ubah = false;
  borang.menyimpan = false;
  tetapBorang(null);

  if (gagal) {
    toast(`Rekod disimpan, tetapi ${gagal} gambar gagal diproses. Kemaskini rekod sekali lagi untuk mencuba semula.`, 'amaran', 8000);
  } else {
    toast({ sekolah: 'Maklumbalas berjaya dihantar.', 'admin-baru': 'Rekod lawatan baharu berjaya disimpan.' }[mod] || 'Rekod berjaya dikemas kini.', 'berjaya');
  }
  // Pautan satu rekod hanya memaparkan rekod itu: selepas rekod baharu dicipta, kembali ke senarai penuh supaya ia kelihatan.
  if (mod === 'admin-baru' && idRekodPautan() && idRekodPautan() !== id) {
    await lihatSemuaRekod();
    return;
  }
  await muatSemula();
}

/** Keluar daripada mod pautan satu rekod (?rekod=…) dan paparkan semua rekod. */
async function lihatSemuaRekod() {
  history.replaceState(null, '', alamatLaman());
  keadaan.rekod = [];
  await muatSemula();
}

const SERENTAK_MUAT_NAIK = 3;
const HAD_MASA_GAMBAR_MS = 90 * 1000;

/** Tolak janji jika melebihi had masa (supaya satu gambar tidak menggantung borang). */
function denganHadMasa(janji, ms) {
  let pemasa;
  return Promise.race([
    janji,
    new Promise((_, tolak) => { pemasa = setTimeout(() => tolak(new Error('Had masa muat naik dicapai.')), ms); }),
  ]).finally(() => clearTimeout(pemasa));
}

/** Muat naik satu gambar dan rekodkan lampirannya. Pulangkan true jika berjaya. */
async function muatNaikSatu(rekodId, jenis, blob) {
  const laluan = `${rekodId}/${jenis}/${crypto.randomUUID()}.jpg`;
  try {
    const { error: eu } = await denganHadMasa(
      sb.storage.from(BALDI).upload(laluan, blob, { contentType: 'image/jpeg', cacheControl: '3600', upsert: false }),
      HAD_MASA_GAMBAR_MS,
    );
    if (eu) throw eu;
  } catch (e) {
    console.warn('Muat naik gagal:', e);
    sb.storage.from(BALDI).remove([laluan]).catch(() => {});
    return false;
  }
  const { error: ei } = await sb.from('lampiran').insert({ rekod_id: rekodId, jenis, laluan });
  if (ei) {
    console.warn('Lampiran gagal direkod:', ei);
    await sb.storage.from(BALDI).remove([laluan]);
    return false;
  }
  return true;
}

/**
 * Padam gambar yang dibuang, kemudian muat naik gambar baharu (beberapa serentak).
 * Pulangkan bilangan kegagalan.
 */
async function prosesGambar(rekodId, kemajuan = () => {}) {
  let gagal = 0;
  const abaiB = tidakPerluDipilih(); // Bahagian B tersembunyi: abaikan perubahan gambarnya.
  const semuaSedia = [...borang.sedia.dapatan, ...(abaiB ? [] : borang.sedia.maklumbalas)];

  for (const lid of borang.buang) {
    const l = semuaSedia.find((x) => x.id === lid);
    if (!l) continue;
    const { data, error } = await sb.from('lampiran').delete().eq('id', lid).select('id');
    if (error || !data?.length) {
      gagal += 1;
      continue;
    }
    const { error: e2 } = await sb.storage.from(BALDI).remove([l.laluan]);
    if (e2) console.warn('Objek storan tidak dipadam:', l.laluan, e2);
    keadaan.urlGambar.delete(l.laluan);
  }

  const tugas = ['dapatan', 'maklumbalas']
    .filter((jenis) => (jenis === 'maklumbalas' ? !abaiB : admin()))
    .flatMap((jenis) => borang.baru[jenis].map((g) => ({ jenis, blob: g.blob })));
  let siap = 0;
  let seterusnya = 0;
  if (tugas.length) kemajuan(0, tugas.length);
  const pekerja = async () => {
    while (seterusnya < tugas.length) {
      const t = tugas[seterusnya++];
      if (!(await muatNaikSatu(rekodId, t.jenis, t.blob))) gagal += 1;
      siap += 1;
      kemajuan(siap, tugas.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(SERENTAK_MUAT_NAIK, tugas.length) }, pekerja));
  return gagal;
}

async function padamRekod(rekod) {
  if (!admin()) return;
  const ya = await sahkan({
    tajuk: 'Padam rekod lawatan?',
    mesej: `Rekod lawatan ke ${namaSekolah(rekod.sekolah_id) || 'sekolah'} pada ${formatTarikh(rekod.tarikh)} serta semua gambarnya akan dipadam secara kekal. Tindakan ini direkodkan dalam log audit.`,
    teksYa: 'Ya, padam rekod',
  });
  if (!ya) return;
  const laluan = rekod.lampiran.map((l) => l.laluan);
  const { data, error } = await sb.from('rekod_lawatan').delete().eq('id', rekod.id).select('id');
  if (error || !data?.length) {
    toast(error ? mesejRalat(error) : 'Rekod tidak dijumpai.', 'ralat');
    return;
  }
  if (laluan.length) {
    const { error: e2 } = await sb.storage.from(BALDI).remove(laluan);
    if (e2) console.warn('Sebahagian gambar tidak dipadam daripada storan:', e2);
  }
  if (borang?.rekod?.id === rekod.id) tetapBorang(null);
  toast('Rekod berjaya dipadam.', 'berjaya');
  await muatSemula();
}

// =====================================================================
// Kongsi pautan dan cetak laporan (A4)
// =====================================================================

function pautanRekodSekolah(id) {
  const url = new URL(alamatLaman(), window.location.href);
  url.searchParams.set('rekod', id);
  return url.href;
}

async function salinPautanRekod(id) {
  const pautan = pautanRekodSekolah(id);
  try {
    await navigator.clipboard.writeText(pautan);
    toast('Pautan sekolah disalin. Hantar kepada sekolah berkenaan.', 'berjaya');
  } catch {
    const medan = document.createElement('textarea');
    medan.value = pautan;
    medan.setAttribute('readonly', '');
    medan.style.position = 'fixed';
    medan.style.opacity = '0';
    document.body.append(medan);
    medan.select();
    const berjaya = document.execCommand('copy');
    medan.remove();
    toast(berjaya ? 'Pautan sekolah disalin. Hantar kepada sekolah berkenaan.' : `Pautan tidak dapat disalin: ${pautan}`, berjaya ? 'berjaya' : 'ralat', 8000);
  }
}

async function cetakRekod(rekod, butang) {
  setSibuk(butang, true);
  try {
    await sediakanUrlGambar(rekod.lampiran.map((l) => l.laluan));
    const c = $('#cetakan');
    isiCetakan(c, rekod, { namaSekolah: namaSekolah(rekod.sekolah_id) || '-', kodSekolah: kodSekolah(rekod.sekolah_id), urlGambar });
    await cetakBekas(c);
  } catch (err) {
    toast(mesejRalat(err, 'Dokumen tidak dapat disediakan untuk cetakan.'), 'ralat');
  } finally {
    setSibuk(butang, false);
  }
}


// =====================================================================
// Tab admin: Sekolah & Log Audit
// =====================================================================

async function tukarPaparan(nama) {
  if (!admin() && nama !== 'rekod') return;
  if (nama !== 'rekod' && !(await bolehTinggalkanBorang())) return;
  if (nama !== 'rekod' && borang?.ubah) tetapBorang(null);
  keadaan.paparan = nama;
  $$('#navTab [data-paparan]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.paparan === nama)));
  $$('[data-paparan-panel]').forEach((p) => { p.hidden = p.dataset.paparanPanel !== nama; });
  if (nama === 'sekolah') {
    paparSekolah();
    muatSekolah().then(paparSekolah).catch((e) => toast(mesejRalat(e), 'ralat'));
  }
  if (nama === 'analisis') muatAnalisis();
  if (nama === 'audit') muatAudit(true);
  if (nama === 'rekod') {
    await muatSekolah().catch(() => {});
    if (!borang?.ubah) tetapBorang(borang?.rekod || null);
    muatSemula();
  }
}

const BULAN_ANALISIS = ['Januari', 'Februari', 'Mac', 'April', 'Mei', 'Jun', 'Julai', 'Ogos', 'September', 'Oktober', 'November', 'Disember'];

function labelBulanAnalisis(kunci) {
  const padan = /^(\d{4})-(\d{2})$/.exec(kunci || '');
  return padan ? `${BULAN_ANALISIS[Number(padan[2]) - 1] || ''} ${padan[1]}` : 'Tarikh tiada';
}

function isiPenapisAnalisis() {
  const bulan = $('#analisisBulan');
  const sekolah = $('#analisisSekolah');
  const bulanDipilih = bulan.value;
  const sekolahDipilih = sekolah.value;
  const bulanUnik = [...new Set(keadaan.rekodAnalisis.map((r) => String(r.tarikh || '').slice(0, 7)).filter((x) => /^\d{4}-\d{2}$/.test(x)))].sort().reverse();
  bulan.innerHTML = '<option value="">Semua bulan</option>' + bulanUnik.map((x) => `<option value="${x}">${esc(labelBulanAnalisis(x))}</option>`).join('');
  sekolah.innerHTML = '<option value="">Semua sekolah</option>' + keadaan.sekolah.map((s) => `<option value="${esc(s.id)}">${esc(s.nama)}</option>`).join('');
  bulan.value = bulanUnik.includes(bulanDipilih) ? bulanDipilih : '';
  sekolah.value = keadaan.sekolah.some((s) => s.id === sekolahDipilih) ? sekolahDipilih : '';
}

function paparAnalisis() {
  const bulanDipilih = $('#analisisBulan').value;
  const sekolahDipilih = $('#analisisSekolah').value;
  const data = keadaan.rekodAnalisis.filter((r) => {
    const bulan = String(r.tarikh || '').slice(0, 7);
    return (!bulanDipilih || bulan === bulanDipilih) && (!sekolahDipilih || r.sekolah_id === sekolahDipilih);
  });
  const ringkasan = { jumlah: data.length, menunggu: 0, tindakan: 0, selesai: 0, ditutup: 0, tidakPerlu: 0 };
  const kumpulan = new Map();
  for (const r of data) {
    if (r.tindakan_tidak_diperlukan) ringkasan.tidakPerlu += 1;
    else {
      if (r.status === 'Menunggu Maklumbalas') ringkasan.menunggu += 1;
      if (r.status === 'Dalam Tindakan') ringkasan.tindakan += 1;
      if (r.status === 'Selesai') ringkasan.selesai += 1;
      if (r.status === 'Ditutup') ringkasan.ditutup += 1;
    }
    const bulan = String(r.tarikh || '').slice(0, 7);
    const kunci = `${r.sekolah_id || ''}|${bulan}`;
    if (!kumpulan.has(kunci)) kumpulan.set(kunci, {
      sekolah: namaSekolah(r.sekolah_id) || 'Sekolah tidak diketahui', bulan, jumlah: 0,
      menunggu: 0, tindakan: 0, selesai: 0, ditutup: 0, tidakPerlu: 0,
    });
    const g = kumpulan.get(kunci);
    g.jumlah += 1;
    if (r.tindakan_tidak_diperlukan) g.tidakPerlu += 1;
    else {
      if (r.status === 'Menunggu Maklumbalas') g.menunggu += 1;
      if (r.status === 'Dalam Tindakan') g.tindakan += 1;
      if (r.status === 'Selesai') g.selesai += 1;
      if (r.status === 'Ditutup') g.ditutup += 1;
    }
  }
  $('#analisisJumlah').textContent = String(ringkasan.jumlah);
  $('#analisisMenunggu').textContent = String(ringkasan.menunggu);
  $('#analisisTindakan').textContent = String(ringkasan.tindakan);
  $('#analisisSelesai').textContent = String(ringkasan.selesai + ringkasan.ditutup);
  $('#analisisTiadaTindakan').textContent = String(ringkasan.tidakPerlu);
  const baris = [...kumpulan.values()].sort((a, b) => a.sekolah.localeCompare(b.sekolah, 'ms') || b.bulan.localeCompare(a.bulan));
  $('#jadualAnalisis').innerHTML = baris.map((r) => `
    <tr><td><strong>${esc(r.sekolah)}</strong></td><td>${esc(labelBulanAnalisis(r.bulan))}</td>
      <td>${r.jumlah}</td><td>${r.menunggu}</td><td>${r.tindakan}</td><td>${r.selesai}</td><td>${r.ditutup}</td><td>${r.tidakPerlu}</td></tr>`).join('');
  $('#analisisJadualBalut').hidden = baris.length === 0;
  $('#analisisKosong').hidden = baris.length > 0;
}

async function muatAnalisis() {
  const butang = $('#btnMuatAnalisis');
  setSibuk(butang, true, 'Memuatkan…');
  $('#jadualAnalisis').innerHTML = '<tr><td colspan="8" class="redup">Memuatkan analisis laporan…</td></tr>';
  $('#analisisJadualBalut').hidden = false;
  $('#analisisKosong').hidden = true;
  try {
    const saiz = 500;
    const semua = [];
    for (let dari = 0; ; dari += saiz) {
      const { data, error } = await sb.from('rekod_lawatan').select('sekolah_id,tarikh,status,tindakan_tidak_diperlukan')
        .order('tarikh', { ascending: false }).range(dari, dari + saiz - 1);
      if (error) throw error;
      semua.push(...(data || []));
      if (!data || data.length < saiz) break;
    }
    keadaan.rekodAnalisis = semua;
    isiPenapisAnalisis();
    paparAnalisis();
    $('#analisisDikemasKini').textContent = `Data dikemas kini: ${formatCapMasa(new Date().toISOString())} · ${semua.length} rekod`;
  } catch (err) {
    $('#jadualAnalisis').innerHTML = `<tr><td colspan="8">${esc(mesejRalat(err, 'Analisis tidak dapat dimuatkan.'))}</td></tr>`;
    toast(mesejRalat(err, 'Analisis tidak dapat dimuatkan.'), 'ralat');
  } finally {
    setSibuk(butang, false);
  }
}

let sekolahDiedit = null;

function paparSekolah() {
  const tb = $('#jadualSekolah');
  if (!keadaan.sekolah.length) {
    tb.innerHTML = '<tr><td colspan="5" class="redup">Tiada sekolah didaftarkan.</td></tr>';
    return;
  }
  tb.innerHTML = keadaan.sekolah.map((s) => `
    <tr>
      <td><strong>${esc(s.nama)}</strong></td>
      <td class="kod">${s.kod ? esc(s.kod) : '<span class="redup">—</span>'}</td>
      <td>${s.emel ? esc(s.emel) : '<span class="redup">Belum didaftarkan — tidak boleh log masuk</span>'}</td>
      <td><span class="lencana ${s.aktif ? 'lencana-aktif' : 'lencana-tidak-aktif'}">${s.aktif ? 'Aktif' : 'Tidak aktif'}</span></td>
      <td><div class="tindakan-sel">
        <button type="button" class="btn btn-garis btn-kecil" data-tindakan="edit" data-id="${esc(s.id)}">Kemaskini</button>
        <button type="button" class="btn btn-garis btn-kecil" data-tindakan="togol" data-id="${esc(s.id)}">${s.aktif ? 'Nyahaktif' : 'Aktifkan'}</button>
        <button type="button" class="btn btn-bahaya-garis btn-kecil" data-tindakan="padam" data-id="${esc(s.id)}">Padam</button>
      </div></td>
    </tr>`).join('');
}

function bukaBorangSekolah(s) {
  sekolahDiedit = s;
  paparMesej($('#mesejSekolah'), '');
  $('#tajukSekolah').textContent = s ? 'Kemaskini sekolah' : 'Tambah sekolah';
  $('#sNama').value = s?.nama || '';
  $('#sKod').value = s?.kod || '';
  $('#sEmel').value = s?.emel || '';
  $('#sAktif').checked = s ? s.aktif : true;
  $('#dialogSekolah').showModal();
  $('#sNama').focus();
}

async function simpanSekolah(e) {
  e.preventDefault();
  const n = {
    nama: $('#sNama').value.trim().replace(/\s+/g, ' '),
    kod: $('#sKod').value.trim().toUpperCase() || null,
    emel: normalEmel($('#sEmel').value) || null,
    aktif: $('#sAktif').checked,
  };
  const m = $('#mesejSekolah');
  if (n.nama.length < 2) return paparMesej(m, 'Sila isi nama sekolah.');
  if (n.kod && !/^[A-Z0-9]{3,12}$/.test(n.kod)) return paparMesej(m, 'Kod sekolah hanya boleh mengandungi huruf dan nombor (3–12 aksara).');
  if (n.emel && !EMEL_SAH.test(n.emel)) return paparMesej(m, 'Format emel tidak sah.');

  const btn = $('#btnSimpanSekolah');
  setSibuk(btn, true, 'Menyimpan…');
  try {
    const q = sekolahDiedit
      ? sb.from('sekolah').update(n).eq('id', sekolahDiedit.id).select('id')
      : sb.from('sekolah').insert(n).select('id');
    const { data, error } = await q;
    if (error) throw error;
    if (!data?.length) throw Object.assign(new Error(''), { code: '42501' });
    $('#dialogSekolah').close();
    toast(sekolahDiedit ? 'Maklumat sekolah dikemas kini.' : 'Sekolah berjaya ditambah.', 'berjaya');
    await muatSekolah();
    paparSekolah();
  } catch (err) {
    paparMesej(m, mesejRalat(err));
  } finally {
    setSibuk(btn, false);
  }
}

async function klikJadualSekolah(e) {
  const b = e.target.closest('[data-tindakan]');
  if (!b) return;
  const s = keadaan.sekolah.find((x) => x.id === b.dataset.id);
  if (!s) return;
  if (b.dataset.tindakan === 'edit') {
    bukaBorangSekolah(s);
    return;
  }
  if (b.dataset.tindakan === 'togol') {
    if (s.aktif) {
      const ya = await sahkan({
        tajuk: 'Nyahaktifkan sekolah?',
        mesej: `${s.nama} tidak akan dapat log masuk sehingga diaktifkan semula. Rekod sedia ada dikekalkan.`,
        teksYa: 'Nyahaktifkan',
      });
      if (!ya) return;
    }
    setSibuk(b, true);
    const { data, error } = await sb.from('sekolah').update({ aktif: !s.aktif }).eq('id', s.id).select('id');
    setSibuk(b, false);
    if (error || !data?.length) {
      toast(mesejRalat(error || { code: '42501' }), 'ralat');
      return;
    }
    toast(s.aktif ? 'Sekolah dinyahaktifkan.' : 'Sekolah diaktifkan.', 'berjaya');
    await muatSekolah();
    paparSekolah();
    return;
  }
  if (b.dataset.tindakan === 'padam') {
    const ya = await sahkan({
      tajuk: 'Padam sekolah?',
      mesej: `${s.nama} akan dipadam. Sekolah yang mempunyai rekod lawatan tidak boleh dipadam — nyahaktifkan sahaja.`,
      teksYa: 'Padam',
    });
    if (!ya) return;
    const { data, error } = await sb.from('sekolah').delete().eq('id', s.id).select('id');
    if (error || !data?.length) {
      toast(mesejRalat(error || { code: '42501' }), 'ralat', 7000);
      return;
    }
    toast('Sekolah dipadam.', 'berjaya');
    await muatSekolah();
    paparSekolah();
  }
}

// ---------- Kata laluan admin (tiada emel dihantar) ----------

function bukaBorangKataLaluan() {
  const p = keadaan.profil;
  paparMesej($('#mesejKataLaluan'), '');
  $('#sasaranKataLaluan').textContent = p.nama ? `${p.nama} (${p.emel})` : p.emel;
  $('#klNamaPengguna').value = p.emel;
  $('#klBaharu').value = '';
  $('#klSahkan').value = '';
  $('#dialogKataLaluan').showModal();
  $('#klBaharu').focus();
}

async function simpanKataLaluan(e) {
  e.preventDefault();
  const m = $('#mesejKataLaluan');
  const baharu = $('#klBaharu').value;
  const masalah = semakKekuatanKataLaluan(baharu);
  if (masalah) {
    paparMesej(m, masalah);
    $('#klBaharu').focus();
    return;
  }
  if (baharu !== $('#klSahkan').value) {
    paparMesej(m, 'Pengesahan kata laluan tidak sepadan.');
    $('#klSahkan').focus();
    return;
  }
  const btn = $('#btnSimpanKataLaluan');
  setSibuk(btn, true, 'Menyimpan…');
  try {
    await tetapKataLaluanPentadbir(keadaan.profil.emel, baharu);
    $('#klBaharu').value = '';
    $('#klSahkan').value = '';
    $('#dialogKataLaluan').close();
    toast('Kata laluan anda telah ditukar.', 'berjaya', 7000);
  } catch (err) {
    paparMesej(m, mesejRalat(err));
  } finally {
    setSibuk(btn, false);
  }
}

// ---------- Log audit ----------

const LABEL_JADUAL = { rekod_lawatan: 'Rekod lawatan', sekolah: 'Sekolah', pentadbir: 'Pentadbir', lampiran: 'Gambar', auth: 'Akaun' };
const LABEL_TINDAKAN = {
  INSERT: 'Tambah', UPDATE: 'Kemaskini', DELETE: 'Padam', 'LOG MASUK': 'Log masuk sekolah', 'TETAP KATA LALUAN': 'Tetapkan kata laluan',
};
const LABEL_MEDAN = {
  sekolah_id: 'sekolah', tarikh: 'tarikh', masa: 'masa', nama_pegawai: 'nama pegawai', jawatan: 'jawatan',
  dapatan: 'dapatan', maklumbalas: 'maklumbalas', status: 'status', tindakan_tidak_diperlukan: 'tidak perlu maklumbalas', nama: 'nama', kod: 'kod', emel: 'emel', aktif: 'status aktif',
};
const MEDAN_ABAI = new Set(['dikemaskini_pada', 'maklumbalas_oleh', 'maklumbalas_pada']);

function ringkasanAudit(a) {
  const d = a.data_baru || a.data_lama || {};
  let asas = '';
  if (a.jadual === 'rekod_lawatan') asas = `${namaSekolah(d.sekolah_id) || 'Sekolah'} · ${formatTarikh(d.tarikh)} · ${d.status || ''}`;
  else if (a.jadual === 'sekolah') asas = d.nama || '';
  else if (a.jadual === 'pentadbir') asas = `${d.nama || ''} (${d.emel || ''})`;
  else if (a.jadual === 'lampiran') asas = `Gambar ${d.jenis || ''}`;
  else if (a.tindakan === 'LOG MASUK') asas = `${d.sekolah || ''}${d.ip ? ` · IP ${d.ip}` : ''}`;
  else if (a.tindakan === 'TETAP KATA LALUAN') asas = `untuk ${d.sasaran || ''}`;
  if (a.tindakan === 'UPDATE' && a.data_lama && a.data_baru) {
    const diubah = Object.keys(a.data_baru)
      .filter((k) => !MEDAN_ABAI.has(k) && JSON.stringify(a.data_baru[k]) !== JSON.stringify(a.data_lama[k]))
      .map((k) => ((k === 'status' || k === 'aktif') ? `${LABEL_MEDAN[k]}: ${a.data_lama[k]} → ${a.data_baru[k]}` : (LABEL_MEDAN[k] || k)));
    if (diubah.length) asas += ` — diubah: ${diubah.join(', ')}`;
  }
  return asas;
}

async function muatAudit(semula) {
  if (semula) keadaan.auditDari = 0;
  const tb = $('#jadualAudit');
  const btn = $('#btnAuditLagi');
  if (semula) tb.innerHTML = '<tr><td colspan="4" class="redup">Memuatkan…</td></tr>';
  setSibuk(btn, true);
  const { data, error } = await sb.from('log_audit')
    .select('id,pada,emel,jadual,tindakan,data_lama,data_baru')
    .order('id', { ascending: false })
    .range(keadaan.auditDari, keadaan.auditDari + SAIZ_AUDIT - 1);
  setSibuk(btn, false);
  if (error) {
    tb.innerHTML = `<tr><td colspan="4">${esc(mesejRalat(error))}</td></tr>`;
    return;
  }
  const html = data.map((a) => `
    <tr>
      <td>${esc(formatCapMasa(a.pada))}</td>
      <td>${a.emel ? esc(a.emel) : '<span class="redup">Sistem / SQL</span>'}</td>
      <td>${esc(LABEL_JADUAL[a.jadual] || a.jadual)} — ${esc(LABEL_TINDAKAN[a.tindakan] || a.tindakan)}</td>
      <td class="perubahan">${esc(ringkasanAudit(a))}</td>
    </tr>`).join('');
  if (semula) tb.innerHTML = html || '<tr><td colspan="4" class="redup">Tiada log.</td></tr>';
  else tb.insertAdjacentHTML('beforeend', html);
  keadaan.auditDari += data.length;
  btn.hidden = data.length < SAIZ_AUDIT;
  $('#infoAudit').textContent = `${keadaan.auditDari} entri dipaparkan`;
}

// =====================================================================
// Peristiwa & permulaan
// =====================================================================

function pasangPeristiwa() {
  // Senarai & penapis
  let pemasa = null;
  $('#carian').addEventListener('input', () => {
    clearTimeout(pemasa);
    pemasa = setTimeout(() => {
      keadaan.penapis.carian = $('#carian').value;
      muatRekod();
    }, 350);
  });
  $('#penapisStatus').addEventListener('change', () => tetapStatus($('#penapisStatus').value));
  $('#penapisSekolah').addEventListener('change', () => tetapSekolah($('#penapisSekolah').value));
  $$('.stat').forEach((b) => b.addEventListener('click', () => tetapStatus(b.dataset.status)));
  $('#btnLagi').addEventListener('click', () => muatRekod({ tambah: true }));
  $('#senaraiRekod').addEventListener('click', klikSenaraiRekod);

  // Borang kiri
  sediakanPilihanMasa();
  $('#btnSemuaRekod').addEventListener('click', lihatSemuaRekod);
  $('#borangRekod').addEventListener('submit', simpanRekod);
  $('#borangRekod').addEventListener('input', () => { if (borang) borang.ubah = true; });
  $('#pilihanMaklumbalas').addEventListener('change', paparBahagianB);
  $('#failDapatan').addEventListener('change', (e) => tambahGambar(e.target, 'dapatan'));
  $('#failMaklumbalas').addEventListener('change', (e) => tambahGambar(e.target, 'maklumbalas'));
  $('#galeriDapatan').addEventListener('click', klikGaleriBorang);
  $('#galeriMaklumbalas').addEventListener('click', klikGaleriBorang);
  $('#btnKosongkan').addEventListener('click', kosongkanBorang);
  $('#btnBatalEdit').addEventListener('click', batalBorang);
  $('#btnTutupBorang').addEventListener('click', batalBorang);
  // Esc: semak perubahan dahulu, jangan tutup terus.
  $('#dialogBorang').addEventListener('cancel', (e) => {
    e.preventDefault();
    batalBorang();
  });
  $('#pilihRekodSekolah').addEventListener('change', async () => {
    const rekod = keadaan.rekodSaya.find((r) => r.id === $('#pilihRekodSekolah').value);
    $('#pilihRekodSekolah').value = '';
    if (!rekod) return;
    await sediakanUrlGambar((rekod.lampiran || []).map((l) => l.laluan));
    editRekod(rekod);
  });

  // Kepala
  $('#btnRekodBaru').addEventListener('click', async () => {
    if (!admin()) {
      $('#btnBukaLogMasuk').click();
      return;
    }
    if (keadaan.paparan !== 'rekod') await tukarPaparan('rekod');
    if (borang?.mod !== 'admin-baru') {
      if (!(await bolehTinggalkanBorang())) return;
      tetapBorang(null);
    }
    bukaDialogBorang();
    $('#fSekolah').focus({ preventScroll: true });
  });
  $('#btnLogKeluar').addEventListener('click', async () => {
    if (!(await bolehTinggalkanBorang())) return;
    logKeluarSendiri = true;
    setSibuk($('#btnLogKeluar'), true);
    await sb.auth.signOut();
    muatSemulaHalaman();
  });
  $('#btnKataLaluanSaya').addEventListener('click', bukaBorangKataLaluan);
  $('#borangKataLaluan').addEventListener('submit', simpanKataLaluan);
  $('#dialogKataLaluan').addEventListener('close', () => {
    $('#klBaharu').value = '';
    $('#klSahkan').value = '';
  });

  // Tab admin
  $$('#navTab [data-paparan]').forEach((b) => b.addEventListener('click', () => tukarPaparan(b.dataset.paparan)));
  $('#btnSekolahBaru').addEventListener('click', () => bukaBorangSekolah(null));
  $('#jadualSekolah').addEventListener('click', klikJadualSekolah);
  $('#borangSekolah').addEventListener('submit', simpanSekolah);
  $('#btnMuatSemulaAudit').addEventListener('click', () => muatAudit(true));
  $('#btnAuditLagi').addEventListener('click', () => muatAudit(false));
  $('#btnMuatAnalisis').addEventListener('click', muatAnalisis);
  $('#analisisBulan').addEventListener('change', paparAnalisis);
  $('#analisisSekolah').addEventListener('change', paparAnalisis);

  // Dialog (kecuali log masuk, diurus oleh log-masuk.js)
  for (const id of ['#dialogSekolah', '#dialogKataLaluan', '#dialogGambar']) {
    $$('[data-tutup]', $(id)).forEach((b) => b.addEventListener('click', () => $(id).close()));
  }
  $('#dialogGambar').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) e.currentTarget.close();
  });
}

async function mula() {
  $('#tahun').textContent = String(new Date().getFullYear());
  mulaJam();
  if (!konfigSah) {
    $('#ralatKonfig').hidden = false;
    $('#senaraiRekod').innerHTML = '';
    paparPanelBorang();
    return;
  }
  pasangPeristiwa();
  await muatPengguna();
  if (keadaan.profil) {
    sb.auth.onAuthStateChange((peristiwa) => {
      if (peristiwa === 'SIGNED_OUT' && !logKeluarSendiri) muatSemulaHalaman('?sebab=tamat');
    });
  }
  try {
    await muatSekolah();
  } catch (e) {
    console.warn('Senarai sekolah tidak dapat dimuatkan:', e);
  }
  tetapBorang(null);
  await muatSemula();
  segarApabilaKembali();
}

mula().catch((e) => {
  console.error(e);
  toast(mesejRalat(e, 'Laman gagal dimuatkan. Muat semula halaman.'), 'ralat');
});
