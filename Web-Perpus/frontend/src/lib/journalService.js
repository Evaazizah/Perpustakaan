/**
 * ==============================================================================
 * LAYANAN PORTAL JURNAL & KARYA ILMIAH MAHASISWA & DOSEN (SIVITAS UIM)
 * ==============================================================================
 * - Sumber data utama: Cloud Firestore koleksi 'academic_journals'
 * - LocalStorage sebagai cache lokal untuk resiliensi offline (PWA)
 * - Terintegrasi dengan collectionService untuk klasifikasi metadata,
 *   kepemilikan UIM vs eksternal, pemisahan tautan DOI/sumber/PDF, dan deduplikasi.
 */

import { db, isFirebaseConfigured } from './firebase';
import {
  collection,
  doc,
  setDoc,
  deleteDoc,
  getDocs,
  updateDoc,
  onSnapshot,
  query,
  where
} from 'firebase/firestore';
import { getStoredBooks } from './bookService';
import {
  ACCESS_LEVELS,
  COLLECTION_TYPES,
  buildDeduplicationIndex,
  classifyCollectionMetadata,
  extractAffiliations,
  findDuplicateMatch,
  isDummyOrTestCollectionRecord,
  isServerConfirmedEmptySnapshot,
  normalizeCollectionRecord,
  runOneTimeLegacyCacheCleanup,
  sanitizeForFirestore
} from './collectionService';

const STORAGE_KEY = 'uim_digilib_journals_cache_v1';

const RAW_INITIAL_SKRIPSI = [
  {
    id: 'uim-skripsi-001',
    jenis_karya: 'skripsi',
    document_type: 'skripsi',
    judul: 'Sistem Temu Kembali Informasi Dokumen Skripsi Berbasis Vector Space Model (VSM) di UPT Perpustakaan UIM',
    tipe_penulis: 'mahasiswa',
    penulis_utama: 'M. Faisol',
    nim_nidn: '2020010045',
    prodi: 'Teknik Informatika (Fakultas Teknik)',
    fakultas: 'Fakultas Teknik UIM',
    rekan_penulis: 'Dr. Eng. Ahmad Zaini, S.T., M.T. (Pembimbing 1)',
    dosen_pembimbing1: 'Dr. Eng. Ahmad Zaini, S.T., M.T.',
    dosen_pembimbing2: 'M. Syafiuddin, M.Kom',
    tahun: 2024,
    tahun_lulus: 2024,
    jenjang: 'S1 - Sarjana',
    nama_jurnal: 'Repositori Tugas Akhir & Skripsi UIM',
    universitas: 'Universitas Islam Madura',
    affiliations: ['Teknik Informatika, Universitas Islam Madura'],
    abstrak_id: 'Penelitian ini membangun sistem temu kembali informasi (information retrieval) naskah skripsi mahasiswa menggunakan algoritma TF-IDF dan Cosine Similarity pada Vector Space Model untuk mempercepat penelusuran referensi civitas akademika.',
    kata_kunci: 'Information Retrieval, Vector Space Model, TF-IDF, Perpustakaan UIM',
    status: 'published',
    source: 'Repositori UIM',
    source_name: 'Repositori Tugas Akhir UIM',
    is_uim_owned: true,
    ownership_status: 'uim_repository',
    access_level: ACCESS_LEVELS.MEMBER_ONLY,
    published_at: '2024-08-15T10:00:00Z',
    view_count: 142,
    download_count: 58
  },
  {
    id: 'uim-skripsi-002',
    jenis_karya: 'skripsi',
    document_type: 'skripsi',
    judul: 'Implementasi Machine Learning untuk Klasifikasi Kualitas Tembakau Madura Berdasarkan Citra Digital',
    tipe_penulis: 'mahasiswa',
    penulis_utama: 'Nurul Hidayati',
    nim_nidn: '2020010088',
    prodi: 'Sistem Informasi (Fakultas Teknik)',
    fakultas: 'Fakultas Teknik UIM',
    rekan_penulis: 'M. Syafiuddin, M.Kom (Pembimbing 1)',
    dosen_pembimbing1: 'M. Syafiuddin, M.Kom',
    dosen_pembimbing2: 'Fathorazi, S.Kom., M.T.',
    tahun: 2024,
    tahun_lulus: 2024,
    jenjang: 'S1 - Sarjana',
    nama_jurnal: 'Repositori Tugas Akhir & Skripsi UIM',
    universitas: 'Universitas Islam Madura',
    affiliations: ['Sistem Informasi, Universitas Islam Madura'],
    abstrak_id: 'Studi komparasi algoritma Random Forest dan Support Vector Machine dalam mengidentifikasi gradasi mutu daun tembakau lokal Madura berbasis ekstraksi fitur warna GLCM dan HSV.',
    kata_kunci: 'Machine Learning, Citra Digital, Tembakau Madura, Random Forest',
    status: 'published',
    source: 'Repositori UIM',
    source_name: 'Repositori Tugas Akhir UIM',
    is_uim_owned: true,
    ownership_status: 'uim_repository',
    access_level: ACCESS_LEVELS.MEMBER_ONLY,
    published_at: '2024-09-02T11:00:00Z',
    view_count: 98,
    download_count: 34
  },
  {
    id: 'uim-skripsi-003',
    jenis_karya: 'skripsi',
    document_type: 'skripsi',
    judul: 'Tinjauan Fiqh Muamalah Terhadap Praktik Jual Beli Tembakau Sistem Timbangan di Kabupaten Pamekasan',
    tipe_penulis: 'mahasiswa',
    penulis_utama: 'Achmad Rifai',
    nim_nidn: '2019040012',
    prodi: 'Hukum Ekonomi Syariah (Fakultas Syariah)',
    fakultas: 'Fakultas Syariah UIM',
    rekan_penulis: 'Prof. Dr. H. Abdurrahman, M.Ag (Pembimbing 1)',
    dosen_pembimbing1: 'Prof. Dr. H. Abdurrahman, M.Ag',
    dosen_pembimbing2: 'Dr. H. Moh. Syarif, M.H.I',
    tahun: 2023,
    tahun_lulus: 2023,
    jenjang: 'S1 - Sarjana',
    nama_jurnal: 'Repositori Tugas Akhir & Skripsi UIM',
    universitas: 'Universitas Islam Madura',
    affiliations: ['Hukum Ekonomi Syariah, Universitas Islam Madura'],
    abstrak_id: 'Analisis yuridis normatif dan empiris mengenai keabsahan akad jual beli tembakau petani di Madura dengan mekanisme pemotongan timbangan menurut perspektif kepatuhan syariah.',
    kata_kunci: 'Fiqh Muamalah, Jual Beli Tembakau, Pamekasan, Hukum Syariah',
    status: 'published',
    source: 'Repositori UIM',
    source_name: 'Repositori Tugas Akhir UIM',
    is_uim_owned: true,
    ownership_status: 'uim_repository',
    access_level: ACCESS_LEVELS.MEMBER_ONLY,
    published_at: '2023-11-20T08:30:00Z',
    view_count: 176,
    download_count: 82
  },
  {
    id: 'uim-skripsi-004',
    jenis_karya: 'skripsi',
    document_type: 'skripsi',
    judul: 'Analisis Resiliensi Finansial Usaha Mikro Berbasis Pembiayaan BMT di Madura Pasca Pandemi',
    tipe_penulis: 'mahasiswa',
    penulis_utama: 'Siti Fatimah',
    nim_nidn: '2020020031',
    prodi: 'Ekonomi Syariah (FEB)',
    fakultas: 'Fakultas Ekonomi dan Bisnis UIM',
    rekan_penulis: 'Dr. Hj. Supriyatun, S.E., M.E.I (Pembimbing 1)',
    dosen_pembimbing1: 'Dr. Hj. Supriyatun, S.E., M.E.I',
    dosen_pembimbing2: 'Ahmad Muzakki, M.E.I',
    tahun: 2024,
    tahun_lulus: 2024,
    jenjang: 'S1 - Sarjana',
    nama_jurnal: 'Repositori Tugas Akhir & Skripsi UIM',
    universitas: 'Universitas Islam Madura',
    affiliations: ['Ekonomi Syariah, Universitas Islam Madura'],
    abstrak_id: 'Penelitian evaluasi efektivitas pembiayaan modal kerja mudharabah dan murabahah Baitul Maal wat Tamwil (BMT) dalam memperkuat daya tahan UMKM pedesaan di Madura.',
    kata_kunci: 'BMT, Pembiayaan Syariah, Usaha Mikro, Resiliensi Finansial',
    status: 'published',
    source: 'Repositori UIM',
    source_name: 'Repositori Tugas Akhir UIM',
    is_uim_owned: true,
    ownership_status: 'uim_repository',
    access_level: ACCESS_LEVELS.MEMBER_ONLY,
    published_at: '2024-07-10T09:00:00Z',
    view_count: 115,
    download_count: 47
  }
];

export const INITIAL_SKRIPSI = RAW_INITIAL_SKRIPSI.map((item, idx) =>
  normalizeCollectionRecord(item, { index: idx })
);

/**
 * Migrasi eksplisit sekali jalan untuk menyalin 4 skripsi UIM ke Cloud Firestore 'academic_journals'.
 * Tidak dipanggil otomatis saat membaca/menghapus agar koleksi kosong di Firestore tampil bersih (0).
 */
export async function migrateUimSkripsiSeedsToFirestore() {
  if (!isFirebaseConfigured() || !db) {
    throw new Error('Firebase Cloud Firestore belum terkonfigurasi.');
  }
  const existingSnap = await getDocs(collection(db, 'academic_journals'));
  const existingIds = new Set(existingSnap.docs.map((d) => String(d.id)));
  const migratedIds = [];
  for (const item of INITIAL_SKRIPSI) {
    const docId = String(item.id);
    if (existingIds.has(docId)) continue;
    await setDoc(doc(db, 'academic_journals', docId), sanitizeForFirestore({ ...item, id: docId }));
    migratedIds.push(docId);
  }
  return { totalSeeds: INITIAL_SKRIPSI.length, migratedIds };
}

function normalizeJournalsList(list = []) {
  const seenIds = new Set();
  const normalized = [];

  for (let i = 0; i < list.length; i++) {
    const raw = list[i];
    if (!raw || typeof raw !== 'object') continue;
    const idStr = String(raw.id || '');
    if (idStr && seenIds.has(idStr)) continue;

    const isExternalSeed = idStr.startsWith('utm-') || idStr.startsWith('crawled-');
    const norm = normalizeCollectionRecord(
      isExternalSeed
        ? { ...raw, is_uim_owned: false, ownership_status: 'external_reference' }
        : raw,
      { index: i }
    );

    seenIds.add(norm.id);
    normalized.push(norm);
  }

  return normalized;
}

function readExistingLocalPendingJournals() {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (j) => j && !isDummyOrTestCollectionRecord(j) && j._pendingSync === true
    );
  } catch (e) {
    return [];
  }
}

/**
 * Mengambil cache jurnal lokal (mengikuti data nyata database tanpa menyuntikkan seed paksa)
 */
export function getStoredJournals() {
  try {
    runOneTimeLegacyCacheCleanup();
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return [];
    }

    const normalizedParsed = normalizeJournalsList(parsed);
    if (normalizedParsed.length !== parsed.length) {
      saveStoredJournals(normalizedParsed);
    }

    return normalizedParsed;
  } catch (e) {
    return [];
  }
}

/**
 * Menyimpan banyak publikasi jurnal/artikel/skripsi sekaligus (Batch Ingestion) dengan deduplikasi
 */
export async function submitJournalBatch(journalsArray) {
  if (!Array.isArray(journalsArray) || journalsArray.length === 0) {
    return Object.assign(getStoredJournals(), {
      syncSummary: { firestoreConfigured: isFirebaseConfigured(), attempted: 0, synced: 0, failed: 0, syncedIds: [], errors: [] }
    });
  }
  const current = getStoredJournals();
  const dedupIndex = buildDeduplicationIndex(current);
  const existingIds = new Set(current.map((j) => String(j.id)));
  const newItems = [];
  const upsertIds = new Set();

  journalsArray.forEach((j, idx) => {
    const isEnrichment = Boolean(j.__isEnrichment);
    const cleanInput = { ...j };
    delete cleanInput.__isEnrichment;
    delete cleanInput.__legacyDocId;
    delete cleanInput.__legacyAction;

    const id = String(cleanInput.id || `karya-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 6)}`);

    const normalized = normalizeCollectionRecord(
      {
        ...cleanInput,
        id,
        status: cleanInput.status || 'published',
        published_at: cleanInput.published_at || new Date().toISOString()
      },
      { index: idx }
    );

    if (!isEnrichment && (existingIds.has(id) || findDuplicateMatch(normalized, dedupIndex))) return;

    if (existingIds.has(id)) upsertIds.add(id);
    newItems.push(normalized);
    existingIds.add(id);
    if (normalized.doi) dedupIndex.set(`doi:${normalized.doi.toLowerCase()}`, normalized);
    if (normalized.source_url) {
      dedupIndex.set(
        `url:${normalized.source_url.toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '')}`,
        normalized
      );
    }
  });

  if (newItems.length === 0) {
    return Object.assign(current, {
      syncSummary: { firestoreConfigured: isFirebaseConfigured(), attempted: 0, synced: 0, failed: 0, syncedIds: [], errors: [] }
    });
  }

  const upsertMap = new Map(newItems.filter((item) => upsertIds.has(item.id)).map((item) => [item.id, item]));
  const updatedExisting = current.map((item) => (upsertMap.has(String(item.id)) ? upsertMap.get(String(item.id)) : item));
  const strictlyNew = newItems.filter((item) => !upsertIds.has(item.id));
  const updated = [...strictlyNew, ...updatedExisting];
  saveStoredJournals(updated);

  const syncSummary = {
    firestoreConfigured: Boolean(isFirebaseConfigured() && db),
    attempted: 0,
    synced: 0,
    failed: 0,
    syncedIds: [],
    errors: []
  };

  if (isFirebaseConfigured() && db) {
    syncSummary.attempted = newItems.length;
    await Promise.all(
      newItems.map(async (item) => {
        try {
          await setDoc(doc(db, 'academic_journals', item.id), sanitizeForFirestore(item));
          syncSummary.synced += 1;
          syncSummary.syncedIds.push(item.id);
        } catch (err) {
          syncSummary.failed += 1;
          syncSummary.errors.push({
            id: item.id,
            message: `${err?.code ? `[${err.code}] ` : ''}${err?.message || 'Gagal menulis jurnal'}`
          });
        }
      })
    );
    if (syncSummary.failed > 0) {
      const failedSet = new Set(syncSummary.errors.map((e) => String(e.id)));
      const cached = getStoredJournals().map((j) => (failedSet.has(String(j.id)) ? { ...j, _pendingSync: true } : j));
      saveStoredJournals(cached);
      console.warn(`Peringatan sinkronisasi batch academic_journals Firestore: ${syncSummary.failed}/${syncSummary.attempted} gagal.`, syncSummary.errors);
    }
  }

  return Object.assign(updated, { syncSummary });
}

/**
 * Menyimpan cache jurnal ke LocalStorage
 */
export function saveStoredJournals(journals) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(journals));
  } catch (e) {
    console.error('Gagal menyimpan cache jurnal', e);
  }
}

function mergeFirestoreWithLocalJournals(firestoreJournals = []) {
  const localPending = readExistingLocalPendingJournals();
  const normalizedLive = normalizeJournalsList(firestoreJournals);
  const combined = [...normalizedLive];
  const seenIds = new Set(combined.map((j) => String(j.id)));
  const dedupIndex = buildDeduplicationIndex(combined);

  localPending.forEach((pendingItem) => {
    const idStr = String(pendingItem.id);
    if (seenIds.has(idStr)) return;
    if (findDuplicateMatch(pendingItem, dedupIndex)) return;
    combined.push(pendingItem);
    seenIds.add(idStr);
  });

  return combined;
}

/**
 * Memproses snapshot Firestore 'academic_journals' sesuai 3 kondisi:
 * 1. Ada data di Firestore -> tampilkan data Firestore (+ antrean offline yang belum tersinkron).
 * 2. Server konfirmasi kosong -> sapu bersih cache lama dan tampilkan [] (0 item).
 * 3. Offline / cache kosong -> pertahankan cache valid yang sudah ada.
 */
function resolveJournalsSnapshot(snapshot) {
  const firestoreJournals = [];
  snapshot.forEach((docSnap) => {
    firestoreJournals.push({ id: docSnap.id, ...docSnap.data() });
  });

  if (firestoreJournals.length > 0) {
    const merged = mergeFirestoreWithLocalJournals(firestoreJournals);
    saveStoredJournals(merged);
    return merged;
  }

  if (isServerConfirmedEmptySnapshot(snapshot)) {
    const unsyncedPending = normalizeJournalsList(readExistingLocalPendingJournals());
    saveStoredJournals(unsyncedPending);
    return unsyncedPending;
  }

  return getStoredJournals();
}

/**
 * Sinkronisasi data jurnal dari Cloud Firestore
 */
export async function syncJournalsFromFirebase({ includeAll = false } = {}) {
  runOneTimeLegacyCacheCleanup();
  if (!isFirebaseConfigured() || !db) return getStoredJournals();
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return getStoredJournals();
  }

  try {
    const colRef = collection(db, 'academic_journals');
    const targetQuery = includeAll ? colRef : query(colRef, where('status', '==', 'published'));
    const snapshot = await getDocs(targetQuery);
    return resolveJournalsSnapshot(snapshot);
  } catch (error) {
    console.warn('Gagal sinkronisasi jurnal dari Firestore, mempertahankan cache lokal yang valid:', error);
    return getStoredJournals();
  }
}

/**
 * Berlangganan (Real-time Subscribe) Data Jurnal Firestore
 */
export function subscribeJournals(callback, { includeAll = false } = {}) {
  callback(getStoredJournals());
  if (!isFirebaseConfigured() || !db) {
    return () => {};
  }

  try {
    const colRef = collection(db, 'academic_journals');
    const targetQuery = includeAll ? colRef : query(colRef, where('status', '==', 'published'));
    const unsubscribe = onSnapshot(
      targetQuery,
      (snapshot) => {
        callback(resolveJournalsSnapshot(snapshot));
      },
      (error) => {
        console.warn('Jurnal snapshot listener error (mempertahankan cache lokal yang valid):', error);
        callback(getStoredJournals());
      }
    );
    return unsubscribe;
  } catch (err) {
    return () => {};
  }
}

/**
 * Pengajuan / Unggah Jurnal & Karya Ilmiah Baru (Buku, Artikel, Jurnal, Skripsi)
 * Menjaga penuh keaslian afiliasi & kepemilikan eksternal tanpa menimpa dengan identitas UIM.
 */
export async function submitJournal(data) {
  const journals = getStoredJournals();
  const id = String(data.id || `karya-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`);

  const isAutoApproved = data.uploader_role === 'admin';
  const requestedType = data.jenis_karya;
  const isManualChoice = Boolean(requestedType && requestedType !== 'auto');
  const classified = isManualChoice
    ? { jenis_karya: requestedType }
    : classifyCollectionMetadata(data);
  const jenisKarya = classified.jenis_karya;

  const extractedAffs = extractAffiliations(data);
  const rawUnivText = String(data.owner_institution || data.universitas || extractedAffs[0] || '').trim();
  const sourceText = String(data.source_name || data.source || '').trim();
  const isUimOwned =
    typeof data.is_uim_owned === 'boolean'
      ? data.is_uim_owned
      : data.ownership_status === 'external_reference'
      ? false
      : !rawUnivText
      ? !/openalex|crossref|doaj|scopus|garuda|sinta|crawling/i.test(sourceText)
      : /universitas islam madura|\buim\b.*madura|uim pamekasan|uim press/i.test(rawUnivText) &&
        !/trunojoyo|negeri|brawijaya|airlangga|politeknik|uin |iain |iai /i.test(rawUnivText);

  const resolvedUniv = rawUnivText || (isUimOwned ? 'Universitas Islam Madura' : 'Institusi Mitra / Eksternal');
  const resolvedAffs = extractedAffs.length > 0 ? extractedAffs : [resolvedUniv];

  // JIKA BUKU: Simpan di Katalog Buku Utama tanpa gambar placeholder palsu
  if (jenisKarya === COLLECTION_TYPES.BUKU) {
    const { addBibliografi } = await import('./bookService');
    const savedBook = await addBibliografi({
      ...data,
      id: id.replace('karya-', 'book-'),
      jenis_karya: 'buku',
      document_type: 'buku',
      manual_override: isManualChoice,
      judul: String(data.judul || '').trim(),
      penulis: String(data.penulis_utama || data.penulis || 'Anonim').trim(),
      kategori: String(data.kategori || 'Umum').trim(),
      isbn: String(data.isbn || '').trim(),
      penerbit: String(data.penerbit || (isUimOwned ? 'UIM Press Pamekasan' : resolvedUniv)).trim(),
      tahun_terbit: Number(data.tahun) || new Date().getFullYear(),
      tahun: Number(data.tahun) || new Date().getFullYear(),
      sinopsis: String(data.sinopsis || data.abstrak_id || '').trim(),
      cover_url: data.cover_url || '',
      file_url: String(data.file_url || '').trim(),
      pdf_url: String(data.pdf_url || '').trim(),
      universitas: resolvedUniv,
      owner_institution: resolvedUniv,
      affiliations: resolvedAffs,
      is_uim_owned: isUimOwned,
      ownership_status: isUimOwned ? 'uim_inventory' : 'external_reference',
      source_name: sourceText || (isUimOwned ? 'Unggahan Sivitas UIM' : 'Sumber Eksternal'),
      uploader_uid: data.uploader_uid || 'anon',
      uploader_nama: data.uploader_nama || (isUimOwned ? 'Civitas UIM' : resolvedUniv),
      uploader_role: data.uploader_role || 'user',
      nim_nidn: data.nim_nidn || '',
      isPromoted: true
    });
    return savedBook;
  }

  const docType =
    jenisKarya === COLLECTION_TYPES.ARTIKEL
      ? 'prosiding'
      : jenisKarya === COLLECTION_TYPES.SKRIPSI
      ? 'skripsi'
      : jenisKarya === COLLECTION_TYPES.PERLU_VERIFIKASI
      ? 'perlu_verifikasi'
      : 'jurnal';

  const defaultVenueIfUim =
    jenisKarya === 'skripsi'
      ? 'Repositori Tugas Akhir & Skripsi UIM'
      : jenisKarya === 'artikel'
      ? data.nama_prosiding || 'Prosiding Ilmiah Sivitas UIM'
      : 'Jurnal Sivitas Akademika UIM';

  const newJournal = normalizeCollectionRecord({
    ...data,
    id,
    jenis_karya: jenisKarya,
    document_type: docType,
    manual_override: isManualChoice,
    judul: String(data.judul || '').trim(),
    tipe_penulis: data.tipe_penulis || (isUimOwned ? 'mahasiswa' : 'eksternal'),
    penulis_utama: String(data.penulis_utama || data.penulis || '').trim(),
    nim_nidn: String(data.nim_nidn || '').trim(),
    prodi: String(
      data.prodi || (isUimOwned && jenisKarya === COLLECTION_TYPES.SKRIPSI ? 'Teknik Informatika (Fakultas Teknik)' : '')
    ).trim(),
    fakultas: String(data.fakultas || (isUimOwned ? 'Universitas Islam Madura' : '')).trim(),
    rekan_penulis: String(data.rekan_penulis || '').trim(),
    universitas: resolvedUniv,
    owner_institution: resolvedUniv,
    is_uim_owned: isUimOwned,
    ownership_status: isUimOwned ? 'uim_repository' : 'external_reference',
    source_name: sourceText || (isUimOwned ? 'Repositori Sivitas UIM' : 'Sumber Publikasi Eksternal'),
    affiliations: resolvedAffs,
    nama_prosiding: String(data.nama_prosiding || '').trim(),
    forum_seminar: String(data.forum_seminar || '').trim(),
    nama_jurnal: String(
      data.nama_jurnal ||
        data.nama_prosiding ||
        data.forum_seminar ||
        (isUimOwned ? defaultVenueIfUim : '')
    ).trim(),
    volume: String(data.volume || '').trim(),
    nomor: String(data.nomor || '').trim(),
    tahun: Number(data.tahun) || new Date().getFullYear(),
    halaman: String(data.halaman || '').trim(),
    issn: String(data.issn || '').trim(),
    doi: String(data.doi || '').trim(),
    dosen_pembimbing1: String(data.dosen_pembimbing1 || '').trim(),
    dosen_pembimbing2: String(data.dosen_pembimbing2 || '').trim(),
    dosen_penguji: String(data.dosen_penguji || '').trim(),
    tahun_lulus: data.tahun_lulus ? Number(data.tahun_lulus) : Number(data.tahun) || new Date().getFullYear(),
    jenjang: String(
      data.jenjang || (isUimOwned && jenisKarya === COLLECTION_TYPES.SKRIPSI ? 'S1 - Sarjana' : '')
    ).trim(),
    abstrak_id: String(data.abstrak_id || data.sinopsis || '').trim(),
    abstrak_en: String(data.abstrak_en || '').trim(),
    kata_kunci: String(data.kata_kunci || '').trim(),
    file_url: String(data.file_url || '').trim(),
    pdf_url: String(data.pdf_url || '').trim(),
    access_level: data.access_level || (isUimOwned ? ACCESS_LEVELS.MEMBER_ONLY : undefined),
    download_allowed: typeof data.download_allowed === 'boolean' ? data.download_allowed : undefined,
    uploader_uid: data.uploader_uid || 'anon',
    uploader_role: data.uploader_role || 'user',
    uploader_nama: data.uploader_nama || (isUimOwned ? 'Civitas UIM' : resolvedUniv),
    status: isAutoApproved ? 'published' : 'pending',
    catatan_pustakawan: '',
    submitted_at: data.submitted_at || new Date().toISOString(),
    published_at: isAutoApproved ? (data.published_at || new Date().toISOString()) : null,
    view_count: Number(data.view_count) || 0,
    download_count: Number(data.download_count) || 0
  });

  const updatedJournals = [newJournal, ...journals];
  saveStoredJournals(updatedJournals);

  let firestoreSyncError = null;
  if (isFirebaseConfigured() && db) {
    try {
      await setDoc(doc(db, 'academic_journals', id), sanitizeForFirestore(newJournal));
    } catch (error) {
      firestoreSyncError = `${error?.code ? `[${error.code}] ` : ''}${error?.message || 'Gagal menyimpan jurnal ke Firestore'}`;
      console.warn('Gagal menyimpan jurnal ke Firestore (tersimpan di cache lokal):', firestoreSyncError, error);
      const cached = getStoredJournals();
      const idx = cached.findIndex((j) => String(j.id) === id);
      if (idx >= 0) {
        cached[idx] = { ...cached[idx], _pendingSync: true };
        saveStoredJournals(cached);
      }
    }
  }

  return firestoreSyncError ? { ...newJournal, _pendingSync: true, firestoreSyncError } : newJournal;
}

/**
 * Mengambil daftar karya akademik yang diunggah oleh pengguna tertentu (Buku, Artikel, Jurnal, Skripsi)
 */
export function getUserAcademicWorks(uid, nimNidn) {
  const journals = getStoredJournals();
  const books = getStoredBooks();
  const cleanUid = String(uid || '').trim();
  const cleanNim = String(nimNidn || '').trim();

  const userJournals = journals.filter((j) => {
    const matchUid = cleanUid && String(j.uploader_uid) === cleanUid;
    const matchNim = cleanNim && String(j.nim_nidn) === cleanNim;
    return matchUid || matchNim;
  });

  const userBooks = books.filter((b) => {
    const matchUid = cleanUid && String(b.uploader_uid) === cleanUid;
    const matchNim = cleanNim && String(b.nim_nidn) === cleanNim;
    return matchUid || matchNim;
  });

  return [...userBooks, ...userJournals];
}

/**
 * Verifikasi & Perbarui Status Jurnal oleh Pustakawan (Admin)
 */
export async function updateJournalStatus(journalId, newStatus, catatan_pustakawan = '') {
  const journals = getStoredJournals();
  const index = journals.findIndex((j) => String(j.id) === String(journalId));
  if (index === -1) throw new Error('Jurnal tidak ditemukan.');

  const now = new Date().toISOString();
  journals[index] = {
    ...journals[index],
    status: newStatus,
    catatan_pustakawan: catatan_pustakawan || '',
    published_at: newStatus === 'published' ? (journals[index].published_at || now) : null,
    updated_at: now
  };

  saveStoredJournals(journals);

  if (isFirebaseConfigured() && db) {
    try {
      const docRef = doc(db, 'academic_journals', String(journalId));
      await updateDoc(docRef, {
        status: newStatus,
        catatan_pustakawan: catatan_pustakawan || '',
        published_at: newStatus === 'published' ? (journals[index].published_at || now) : null,
        updated_at: now
      });
    } catch (err) {
      console.warn('Gagal memperbarui status jurnal di Firestore:', err);
    }
  }

  return journals[index];
}

/**
 * Menghapus Jurnal di Cloud Firestore & Cache Lokal
 */
export async function deleteJournal(journalId) {
  const cleanId = String(journalId);
  const journals = getStoredJournals();

  if (isFirebaseConfigured() && db) {
    try {
      await deleteDoc(doc(db, 'academic_journals', cleanId));
    } catch (err) {
      const code = err?.code || '';
      const msg = `${code ? `[${code}] ` : ''}${err?.message || 'Gagal menghapus jurnal dari Firestore'}`;
      console.error('Gagal menghapus jurnal dari Firestore:', msg, err);
      throw Object.assign(new Error(msg), { code });
    }
  }

  const filtered = journals.filter((j) => String(j.id) !== cleanId);
  saveStoredJournals(filtered);
  return filtered;
}

/**
 * Tingkatkan counter pembaca jurnal
 */
export async function incrementJournalView(journalId) {
  const journals = getStoredJournals();
  const index = journals.findIndex((j) => String(j.id) === String(journalId));
  if (index !== -1) {
    journals[index].view_count = (journals[index].view_count || 0) + 1;
    saveStoredJournals(journals);

    if (isFirebaseConfigured() && db) {
      try {
        const docRef = doc(db, 'academic_journals', String(journalId));
        await updateDoc(docRef, { view_count: journals[index].view_count });
      } catch (e) {}
    }
  }
}

/**
 * Tingkatkan counter unduhan PDF jurnal
 */
export async function incrementJournalDownload(journalId) {
  const journals = getStoredJournals();
  const index = journals.findIndex((j) => String(j.id) === String(journalId));
  if (index !== -1) {
    journals[index].download_count = (journals[index].download_count || 0) + 1;
    saveStoredJournals(journals);

    if (isFirebaseConfigured() && db) {
      try {
        const docRef = doc(db, 'academic_journals', String(journalId));
        await updateDoc(docRef, { download_count: journals[index].download_count });
      } catch (e) {}
    }
  }
}
