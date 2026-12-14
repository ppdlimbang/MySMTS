// Templat "Cetak Laporan": SATU halaman A4 bagi satu rekod lawatan.
// Kepala ringkas dengan Jata Negara, maklumat lawatan padat, tarikh dalam bentuk nombor,
// dan saiz gambar mengecil mengikut bilangan gambar supaya laporan sentiasa muat satu halaman.
import { esc, formatMasa, formatTarikhNombor, formatCapMasaNombor, labelStatus } from './util.js';
import { KONFIG } from './klien.js';

const svg = (isi) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${isi}</svg>`;
const IKON = {
  sekolah: svg('<path d="M3 21h18"/><path d="M5 21V10l7-5 7 5v11"/><path d="M9 21v-6h6v6"/>'),
  tarikh: svg('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  masa: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  pegawai: svg('<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>'),
  jawatan: svg('<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18"/>'),
  kamera: svg('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>'),
};

const JATA = 'img/jata-negara.png';

const KELAS_STATUS = {
  'Menunggu Maklumbalas': 'menunggu',
  'Dalam Tindakan': 'tindakan',
  Selesai: 'selesai',
  Ditutup: 'ditutup',
};

const dua = (n) => String(n).padStart(2, '0');

/**
 * Susunan grid mengikut bilangan gambar (maksimum 10 setiap bahagian, paling banyak 2 baris).
 * Lebih banyak gambar = lebih banyak lajur = gambar lebih kecil.
 *   1-2 → 2 lajur, 3 → 3, 4 → 4, 5-6 → 3×2, 7-8 → 4×2, 9-10 → 5×2
 */
function lajurGaleri(n) {
  if (n <= 2) return 2;
  if (n <= 4) return n;
  if (n <= 6) return 3;
  if (n <= 8) return 4;
  return 5;
}

const MM = 96 / 25.4; // piksel bagi 1 mm (CSS)
const TINGGI_HALAMAN_MM = 265; // sama dengan .cl-halaman (ruang boleh cetak A4 selepas margin, dengan lebihan)
const SKALA_FOTO_MIN = 0.4;
const SKALA_FOTO_MAKS = 1.5;
const SKALA_TEKS_MIN = 0.74;

/**
 * Laporan ialah SATU halaman A4. Ukur ketinggian semula jadi laporan, kemudian:
 *   1. jika ada ruang kosong, besarkan gambar (--skala-foto > 1) supaya halaman kelihatan penuh;
 *   2. jika terlebih, kecilkan gambar sehingga muat;
 *   3. jika masih tidak muat (teks sangat panjang), kecilkan teks (--skala-teks).
 * Halaman cetakan juga dihadkan kepada satu helaian A4 (lihat .cl-halaman dalam app.css).
 */
function muatkanSatuHalaman(bekas) {
  const halaman = bekas.querySelector('.cl-halaman');
  if (!halaman) return;
  bekas.style.removeProperty('--skala-foto');
  bekas.style.removeProperty('--skala-teks');
  bekas.classList.remove('cl-tanpa-pengesahan', 'cl-padat');
  bekas.classList.add('cl-ukur');
  try {
    const had = TINGGI_HALAMAN_MM * MM;
    const terlebih = () => halaman.getBoundingClientRect().height > had;
    let foto = 1;
    if (bekas.querySelector('.cl-bingkai') && !terlebih()) {
      while (foto < SKALA_FOTO_MAKS) {
        const cuba = Math.min(SKALA_FOTO_MAKS, foto + 0.05);
        bekas.style.setProperty('--skala-foto', cuba.toFixed(2));
        if (terlebih()) break;
        foto = cuba;
      }
      bekas.style.setProperty('--skala-foto', foto.toFixed(2));
    }
    while (terlebih() && foto > SKALA_FOTO_MIN && bekas.querySelector('.cl-bingkai')) {
      foto = Math.max(SKALA_FOTO_MIN, foto - 0.03);
      bekas.style.setProperty('--skala-foto', foto.toFixed(2));
    }
    // Mod padat: sembunyikan kapsyen gambar dan rapatkan jarak.
    if (terlebih()) bekas.classList.add('cl-padat');
    let teks = 1;
    while (terlebih() && teks > SKALA_TEKS_MIN) {
      teks = Math.max(SKALA_TEKS_MIN, teks - 0.02);
      bekas.style.setProperty('--skala-teks', teks.toFixed(2));
    }
    // Pilihan terakhir bagi kandungan yang sangat panjang: gugurkan ruang tandatangan.
    if (terlebih()) bekas.classList.add('cl-tanpa-pengesahan');
  } finally {
    bekas.classList.remove('cl-ukur');
  }
}

function medan(ikon, label, nilai, kelas) {
  return `<div class="cl-medan ${kelas}">
      <span class="cl-ikon">${ikon}</span>
      <div><span class="cl-label">${esc(label)}</span><span class="cl-nilai">${nilai}</span></div>
    </div>`;
}

/**
 * Isi bekas cetakan dengan laporan A4 bagi satu rekod.
 * @param {HTMLElement} bekas  Elemen #cetakan
 * @param {object} rekod       Rekod lawatan (dengan senarai lampiran)
 * @param {{ namaSekolah: string, kodSekolah?: string, urlGambar: (laluan: string) => string }} p
 */
export function isiCetakan(bekas, rekod, { namaSekolah, kodSekolah, urlGambar }) {
  const lampiran = rekod.lampiran || [];
  const gambar = (jenis) => lampiran.filter((l) => l.jenis === jenis && urlGambar(l.laluan));
  const galeri = (senarai, kapsyen) => {
    if (!senarai.length) {
      return `<p class="cl-tiada-gambar">${IKON.kamera}<span>Tiada lampiran gambar.</span></p>`;
    }
    return `<div class="cl-galeri cl-lajur-${lajurGaleri(senarai.length)}">${senarai.map((l, i) => `
      <figure class="cl-foto">
        <div class="cl-bingkai"><img src="${esc(urlGambar(l.laluan))}" alt=""></div>
        <figcaption><strong>FOTO ${dua(i + 1)}</strong><span>${esc(kapsyen)}</span></figcaption>
      </figure>`).join('')}</div>`;
  };
  const teks = (nilai, ganti) => (nilai && String(nilai).trim()
    ? `<div class="cl-teks">${esc(nilai)}</div>`
    : `<div class="cl-teks cl-kosong">${esc(ganti)}</div>`);

  const gambarA = gambar('dapatan');
  const gambarB = gambar('maklumbalas');
  const status = String(rekod.status || '');
  const tidakPerluTindakan = Boolean(rekod.tindakan_tidak_diperlukan);
  const organisasi = KONFIG.namaOrganisasi;
  bekas.dataset.tajuk = `Laporan Lawatan – ${namaSekolah || 'Sekolah'} – ${formatTarikhNombor(rekod.tarikh).replaceAll('/', '-')}`;

  bekas.innerHTML = `
    <div class="cl-halaman">
      <header class="cl-kepala">
        <img class="cl-jata" src="${JATA}" alt="Jata Negara">
        <div class="cl-kepala-teks">
          <span class="cl-organisasi">${esc(organisasi.toUpperCase())} · SARAWAK</span>
          <h2>BORANG MAKLUMBALAS &amp; TINDAKAN SEKOLAH</h2>
        </div>
        <span class="cl-pil">MySMTS</span>
      </header>

      <div class="cl-maklumat">
        ${medan(IKON.sekolah, 'Nama Sekolah', `${esc(namaSekolah || '-')}${kodSekolah ? ` <small>(${esc(kodSekolah)})</small>` : ''}`, 'cl-m-sekolah emas')}
        ${medan(IKON.tarikh, 'Tarikh Lawatan', esc(formatTarikhNombor(rekod.tarikh)), 'cl-m-tarikh')}
        ${medan(IKON.masa, 'Masa', esc(formatMasa(rekod.masa) || '-'), 'cl-m-masa')}
        ${medan(IKON.pegawai, 'Nama Pegawai PPD', esc(rekod.nama_pegawai || '-'), 'cl-m-pegawai')}
        ${medan(IKON.jawatan, 'Jawatan Pegawai', esc(rekod.jawatan || '-'), 'cl-m-jawatan emas')}
      </div>

      <section class="cl-bahagian cl-a">
        <div class="cl-bahagian-kepala">
          <span class="cl-lencana">BAHAGIAN A</span>
          <h3>DAPATAN &amp; TEGURAN PEGAWAI PPD</h3>
          <span class="cl-nombor">01</span>
        </div>
        <div class="cl-bahagian-isi">
          ${teks(rekod.dapatan, '[Tiada dapatan direkodkan]')}
          <div class="cl-subtajuk"><span>Lampiran Gambar Dapatan</span></div>
          ${galeri(gambarA, 'Bukti Dapatan Lawatan')}
        </div>
      </section>

      <section class="cl-bahagian cl-b">
        <div class="cl-bahagian-kepala">
          <span class="cl-lencana">BAHAGIAN B</span>
          <h3>MAKLUMBALAS &amp; TINDAKAN PIHAK SEKOLAH</h3>
          <span class="cl-status ${tidakPerluTindakan ? 'tidak-perlu' : KELAS_STATUS[status] || ''}">${esc((tidakPerluTindakan ? 'Tidak Perlu Maklumbalas' : labelStatus(status)).toUpperCase())}</span>
          <span class="cl-nombor">02</span>
        </div>
        <div class="cl-bahagian-isi">
          ${tidakPerluTindakan
            ? `<div class="cl-teks cl-tidak-perlu-teks">PPD menetapkan bahawa maklumbalas dan tindakan sekolah tidak diperlukan bagi lawatan ini.</div>${rekod.maklumbalas ? teks(rekod.maklumbalas, '') : ''}`
            : teks(rekod.maklumbalas, '[Belum ada maklumbalas daripada pihak sekolah]')}
          <div class="cl-subtajuk">
            <span>Lampiran Gambar Tindakan</span>
            ${rekod.ditutup_pada ? `<span class="cl-tarikh-sah">Disahkan PPD: <strong>${esc(formatTarikhNombor(rekod.ditutup_pada))}</strong></span>` : ''}
            <span class="cl-tarikh-tindakan">Tarikh Tindakan: <strong>${rekod.maklumbalas_pada ? esc(formatTarikhNombor(rekod.maklumbalas_pada)) : '-'}</strong></span>
          </div>
          ${galeri(gambarB, 'Bukti Tindakan Sekolah')}
        </div>
      </section>

      <div class="cl-pengesahan">
        <div>
          <span>Disediakan oleh (Pegawai PPD):</span>
          <span class="cl-tandatangan"></span>
          <strong>${esc(rekod.nama_pegawai || '')}</strong>
          <span>${esc(rekod.jawatan || '')}</span>
        </div>
        <div>
          <span>Pengesahan Pihak Sekolah:</span>
          <span class="cl-tandatangan"></span>
          <strong>Guru Besar / Pengetua</strong>
          <span>(Tandatangan &amp; Cop Rasmi)</span>
        </div>
      </div>

      <footer class="cl-kaki">
        <span class="cl-kaki-jenama">MySMTS · ${esc(organisasi)}, Sarawak</span>
        <span class="cl-kaki-cetak">Dicetak ${esc(formatCapMasaNombor(new Date().toISOString()))}</span>
      </footer>
    </div>`;
}

/** Tunggu semua gambar dimuatkan (maksimum 10 saat), muatkan ke satu halaman, kemudian cetak. */
export async function cetakBekas(bekas) {
  const imej = [...bekas.querySelectorAll('img')];
  await Promise.race([
    Promise.all(imej.map((img) => (img.complete ? null : new Promise((r) => { img.onload = r; img.onerror = r; })))),
    new Promise((r) => setTimeout(r, 10000)),
  ]);
  muatkanSatuHalaman(bekas);
  // Tajuk dokumen menjadi nama fail PDF dan kepala cetakan pelayar.
  const tajukAsal = document.title;
  if (bekas.dataset.tajuk) document.title = bekas.dataset.tajuk;
  try {
    window.print();
  } finally {
    setTimeout(() => { document.title = tajukAsal; }, 1000);
  }
}
