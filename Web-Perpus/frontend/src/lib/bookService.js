/**
 * ==============================================================================
 * LAYANAN KATALOG BIBLIOGRAFI BUKU: CLOUD FIRESTORE UTAMA
 * ==============================================================================
 * Sesuai Ketetapan Arsitektur:
 * - Sumber data utama: Cloud Firestore koleksi 'books'.
 * - LocalStorage digunakan sebagai cache lokal untuk resiliensi offline (PWA).
 * - Real-time sync via onSnapshot.
 * - Menggunakan collectionService untuk klasifikasi metadata, kepemilikan UIM vs
 *   referensi luar, ketersediaan fisik nyata, dan validasi cover.
 */

import { db, isFirebaseConfigured } from './firebase';
import {
  collection,
  doc,
  setDoc,
  deleteDoc,
  getDocs,
  updateDoc,
  onSnapshot
} from 'firebase/firestore';

import {
  COLLECTION_TYPES,
  buildDeduplicationIndex,
  classifyCollectionMetadata,
  findDuplicateMatch,
  isDummyOrTestCollectionRecord,
  isServerConfirmedEmptySnapshot,
  normalizeCollectionRecord,
  normalizeText,
  runOneTimeLegacyCacheCleanup,
  sanitizeCoverUrl,
  sanitizeForFirestore
} from './collectionService';

const STORAGE_KEY = 'uim_digilib_books_cache_v5';
const LOANS_CACHE_KEY = 'uim_digilib_circulation_cache_v5';

function readCachedActiveLoans() {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(LOANS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((l) => l.status === 'dipinjam' || l.status === 'terlambat')
      : [];
  } catch (e) {
    return [];
  }
}

// Koleksi Awal Standar UIM & Buku Ilmiah Terverifikasi dari Berkas Crawling
const RAW_UIM_SEEDS = [
  {
    id: 'uim-b001',
    judul: 'Metodologi Penelitian Hukum Islam',
    penulis: 'Prof. Dr. H. Abdurrahman, M.Ag',
    kategori: 'Ilmu Agama Islam',
    isbn: '978-602-893-112-1',
    penerbit: 'UIM Press Pamekasan',
    universitas: 'Universitas Islam Madura',
    tahun_terbit: 2023,
    tahun: 2023,
    salin: 3,
    total_eksemplar: 3,
    lokasi_rak: 'Rak 101 - FAI',
    sinopsis: 'Panduan komprehensif metodologi penelitian hukum syariah, ushul fiqh kontemporer, dan studi kasus peradilan agama di Madura.',
    cover_url: 'https://images.unsplash.com/photo-1532012164546-f432f2e3edd4?w=600&auto=format&fit=crop&q=80',
    jenis_karya: 'buku',
    document_type: 'buku',
    is_uim_owned: true,
    ownership_status: 'uim_inventory',
    is_physical: true,
    source_name: 'Inventaris Perpustakaan UIM',
    manual_override: true,
    isPromoted: true,
    updatedAt: '2026-11-10T08:00:00.000Z'
  },
  {
    id: 'uim-b002',
    judul: 'Rekayasa Perangkat Lunak Modern dengan React & Python',
    penulis: 'Dr. Eng. Ahmad Zaini, S.T., M.T.',
    kategori: 'Teknologi Informasi',
    isbn: '978-602-623-224-3',
    penerbit: 'Informatika Press',
    universitas: 'Universitas Islam Madura',
    tahun_terbit: 2024,
    tahun: 2024,
    salin: 4,
    total_eksemplar: 4,
    lokasi_rak: 'Rak 204 - FT',
    sinopsis: 'Kupas tuntas arsitektur Single Page Application (SPA), Progressive Web App (PWA), FastAPI asinkron, dan integrasi Machine Learning.',
    cover_url: 'https://images.unsplash.com/photo-1517694712202-14dd9538aa97?w=600&auto=format&fit=crop&q=80',
    jenis_karya: 'buku',
    document_type: 'buku',
    is_uim_owned: true,
    ownership_status: 'uim_inventory',
    is_physical: true,
    source_name: 'Inventaris Perpustakaan UIM',
    manual_override: true,
    isPromoted: true,
    updatedAt: '2026-11-10T08:00:00.000Z'
  },
  {
    id: 'uim-b003',
    judul: 'Kecerdasan Buatan & Sistem Rekomendasi Cerdas',
    penulis: 'M. Syafiuddin, M.Kom',
    kategori: 'Teknologi Informasi',
    isbn: '978-602-554-781-0',
    penerbit: 'Mitra Wacana Media',
    universitas: 'Universitas Islam Madura',
    tahun_terbit: 2023,
    tahun: 2023,
    salin: 2,
    total_eksemplar: 2,
    lokasi_rak: 'Rak 204 - FT',
    sinopsis: 'Membahas collaborative filtering, cosine similarity, matrix factorization SVD, dan implementasi scikit-learn praktis.',
    cover_url: 'https://images.unsplash.com/photo-1518770660439-4636190af475?w=600&auto=format&fit=crop&q=80',
    jenis_karya: 'buku',
    document_type: 'buku',
    is_uim_owned: true,
    ownership_status: 'uim_inventory',
    is_physical: true,
    source_name: 'Inventaris Perpustakaan UIM',
    manual_override: true,
    isPromoted: true,
    updatedAt: '2026-11-10T08:00:00.000Z'
  },
  {
    id: 'uim-b004',
    judul: 'Ekonomi Syariah: Prinsip dan Praktik Perbankan Madura',
    penulis: 'Dr. Hj. Supriyatun, S.E., M.E.I',
    kategori: 'Ekonomi Islam',
    isbn: '978-602-112-990-4',
    penerbit: 'RajaGrafindo Persada',
    universitas: 'Universitas Islam Madura',
    tahun_terbit: 2022,
    tahun: 2022,
    salin: 2,
    total_eksemplar: 2,
    lokasi_rak: 'Rak 302 - FE',
    sinopsis: 'Analisis pembiayaan mudharabah, murabahah, dan potensi penguatan ekonomi berbasis pesantren di wilayah Madura.',
    cover_url: 'https://images.unsplash.com/photo-1497633762265-9d179a990aa6?w=600&auto=format&fit=crop&q=80',
    jenis_karya: 'buku',
    document_type: 'buku',
    is_uim_owned: true,
    ownership_status: 'uim_inventory',
    is_physical: true,
    source_name: 'Inventaris Perpustakaan UIM',
    manual_override: true,
    isPromoted: true,
    updatedAt: '2026-11-10T08:00:00.000Z'
  }
];

export const INITIAL_SEEDS = RAW_UIM_SEEDS.map((b, idx) =>
  normalizeCollectionRecord(b, { index: idx })
);

/**
 * Migrasi eksplisit sekali jalan untuk menyalin 4 buku UIM (uim-b001..uim-b004)
 * ke koleksi Cloud Firestore 'books' dengan ID dokumen tetap tanpa duplikasi.
 * Tidak dijalankan otomatis saat membaca/menghapus agar data yang dihapus admin tidak muncul kembali.
 */
export async function migrateUimSeedsToFirestore() {
  if (!isFirebaseConfigured() || !db) {
    throw new Error('Firebase Cloud Firestore belum terkonfigurasi.');
  }
  const existingSnap = await getDocs(collection(db, 'books'));
  const existingIds = new Set(existingSnap.docs.map((d) => String(d.id)));
  const migratedIds = [];

  for (const seed of INITIAL_SEEDS) {
    const docId = String(seed.id);
    if (existingIds.has(docId)) continue;
    await setDoc(doc(db, 'books', docId), sanitizeForFirestore({ ...seed, id: docId }));
    migratedIds.push(docId);
  }
  return { totalSeeds: INITIAL_SEEDS.length, migratedIds };
}

/**
 * Deteksi jenis karya berbasis metadata: buku, jurnal, artikel, skripsi, atau perlu_verifikasi
 */
export function detectKaryaType(item) {
  return classifyCollectionMetadata(item).jenis_karya;
}

export function normalizeStoredBooksList(list = []) {
  const activeLoans = readCachedActiveLoans();
  const seenIds = new Set();
  const normalizedList = [];

  for (let i = 0; i < list.length; i++) {
    const raw = list[i];
    if (!raw || typeof raw !== 'object') continue;
    const idStr = String(raw.id || '');
    if (idStr && seenIds.has(idStr)) continue;

    const norm = normalizeCollectionRecord(raw, { activeLoans, index: i });

    // Jangan tampilkan item non-buku hasil kebocoran cache crawled lama di daftar buku
    if (
      (String(norm.id).startsWith('crawled-') || String(norm.id).startsWith('utm-')) &&
      norm.jenis_karya !== COLLECTION_TYPES.BUKU &&
      norm.jenis_karya !== COLLECTION_TYPES.PERLU_VERIFIKASI
    ) {
      continue;
    }

    seenIds.add(norm.id);
    normalizedList.push(norm);
  }

  return normalizedList;
}

function readExistingLocalPendingBooks() {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((b) => b && b._pendingSync === true && !isDummyOrTestCollectionRecord(b))
      : [];
  } catch (e) {
    return [];
  }
}

export function getStoredBooks() {
  try {
    runOneTimeLegacyCacheCleanup();
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return [];
    }

    const booksOnly = normalizeStoredBooksList(parsed);
    if (booksOnly.length !== parsed.length) {
      saveStoredBooks(booksOnly);
    }

    return booksOnly;
  } catch (e) {
    return [];
  }
}

export function saveStoredBooks(books) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(books));
  } catch (e) {
    console.error('Gagal menyimpan cache buku', e);
  }
}

/**
 * Memproses snapshot Firestore 'books' dengan Firestore sebagai sumber kebenaran utama.
 * Tidak menyuntikkan ulang RAW_UIM_SEEDS saat data telah dihapus admin.
 */
function resolveBooksSnapshot(snapshot) {
  const firestoreBooks = [];
  snapshot.forEach((docSnap) => {
    firestoreBooks.push({ id: docSnap.id, ...docSnap.data() });
  });

  if (firestoreBooks.length > 0) {
    const normalized = normalizeStoredBooksList(firestoreBooks);
    const serverIds = new Set(normalized.map((b) => String(b.id)));
    const unsyncedPending = readExistingLocalPendingBooks().filter(
      (b) => !serverIds.has(String(b.id))
    );
    const combined = [...unsyncedPending, ...normalized];
    saveStoredBooks(combined);
    return combined;
  }

  if (isServerConfirmedEmptySnapshot(snapshot)) {
    // Server konfirmasi kosong: pertahankan hanya entri offline yang belum tersinkron (jika ada)
    const unsyncedLocal = normalizeStoredBooksList(readExistingLocalPendingBooks());
    saveStoredBooks(unsyncedLocal);
    return unsyncedLocal;
  }

  // Kondisi offline / snapshot cache kosong: jangan timpa cache valid yang tersedia
  return getStoredBooks();
}

/**
 * Sinkronisasi data katalog buku langsung dari Cloud Firestore
 */
export async function syncBooksFromFirebase() {
  runOneTimeLegacyCacheCleanup();
  if (!isFirebaseConfigured() || !db) return getStoredBooks();
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return getStoredBooks();
  }

  try {
    const colRef = collection(db, 'books');
    const snapshot = await getDocs(colRef);
    return resolveBooksSnapshot(snapshot);
  } catch (error) {
    console.warn('Gagal sinkronisasi buku dari Firestore, mempertahankan cache lokal yang valid:', error);
    return getStoredBooks();
  }
}

/**
 * Normalisasi aman untuk nilai teks dari array, objek, angka, atau string
 */
export function normalizeString(val, fallback = '') {
  return normalizeText(val, fallback);
}

/**
 * Tambah Bibliografi Baru ke Firestore & Cache Lokal
 */
export async function addBibliografi(newBook) {
  const books = getStoredBooks();
  const activeLoans = readCachedActiveLoans();
  const bookId = String(newBook.id || `book-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`);

  const isUimOwned =
    typeof newBook.is_uim_owned === 'boolean'
      ? newBook.is_uim_owned
      : !newBook.universitas || /universitas islam madura|\buim\b/i.test(String(newBook.universitas));

  const book = normalizeCollectionRecord(
    {
      ...newBook,
      id: bookId,
      is_uim_owned: isUimOwned,
      source_name: newBook.source_name || newBook.source || (isUimOwned ? 'Input Manual Admin UIM' : 'Sumber Eksternal'),
      isPromoted: newBook.isPromoted !== false,
      updatedAt: new Date().toISOString()
    },
    { activeLoans }
  );

  // Simpan ke Firestore terlebih dahulu agar konsisten dengan Security Rules
  if (isFirebaseConfigured() && db) {
    try {
      await setDoc(doc(db, 'books', book.id), sanitizeForFirestore(book));
    } catch (err) {
      const code = err?.code || '';
      const msg = `${code ? `[${code}] ` : ''}${err?.message || 'Gagal menyimpan buku ke Firestore'}`;
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      if (!isOffline) {
        console.error('Gagal menyimpan buku ke Firestore:', msg, err);
        throw Object.assign(new Error(msg), { code });
      }
      const pendingBook = { ...book, _pendingSync: true, firestoreSyncError: msg };
      const existingIdx = books.findIndex((b) => String(b.id) === book.id);
      if (existingIdx >= 0) books[existingIdx] = pendingBook;
      else books.unshift(pendingBook);
      saveStoredBooks(books);
      return pendingBook;
    }
  }

  const existingIdx = books.findIndex((b) => String(b.id) === book.id);
  if (existingIdx >= 0) {
    books[existingIdx] = book;
  } else {
    books.unshift(book);
  }
  saveStoredBooks(books);
  return book;
}

/**
 * Tambah Banyak Bibliografi Sekaligus (Batch Ingestion) dengan deduplikasi & klasifikasi metadata
 */
export async function addBibliografiBatch(booksArray) {
  if (!Array.isArray(booksArray) || booksArray.length === 0) {
    return Object.assign([], {
      syncSummary: { firestoreConfigured: isFirebaseConfigured(), attempted: 0, synced: 0, failed: 0, syncedIds: [], errors: [] }
    });
  }
  const books = getStoredBooks();
  const activeLoans = readCachedActiveLoans();
  const dedupIndex = buildDeduplicationIndex(books);
  const now = new Date().toISOString();

  const formattedBooks = [];
  const upsertMap = new Map();

  booksArray.forEach((newBook, idx) => {
    const isEnrichment = Boolean(newBook.__isEnrichment);
    const bookId = String(newBook.id || `book-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 5)}`);
    const cleanInput = { ...newBook };
    delete cleanInput.__isEnrichment;
    delete cleanInput.__legacyDocId;
    delete cleanInput.__legacyAction;

    const normalized = normalizeCollectionRecord(
      {
        ...cleanInput,
        id: bookId,
        isPromoted: typeof cleanInput.isPromoted === 'boolean' ? cleanInput.isPromoted : false,
        updatedAt: now
      },
      { activeLoans, index: idx }
    );

    if (isEnrichment) {
      upsertMap.set(normalized.id, normalized);
      formattedBooks.push(normalized);
      return;
    }

    const dup = findDuplicateMatch(normalized, dedupIndex);
    if (dup) {
      return;
    }

    formattedBooks.push(normalized);
    // Tambahkan ke index agar duplikat dalam 1 batch juga ikut terdeteksi
    if (normalized.doi) dedupIndex.set(`doi:${normalized.doi.toLowerCase()}`, normalized);
    if (normalized.isbn) dedupIndex.set(`isbn:${normalized.isbn.replace(/[^0-9Xx]/g, '').toLowerCase()}`, normalized);
  });

  if (formattedBooks.length === 0) {
    return Object.assign([], {
      syncSummary: { firestoreConfigured: isFirebaseConfigured(), attempted: 0, synced: 0, failed: 0, syncedIds: [], errors: [] }
    });
  }

  const remainingBooks = books.map((b) => (upsertMap.has(String(b.id)) ? upsertMap.get(String(b.id)) : b));
  const newlyAdded = formattedBooks.filter((b) => !books.some((old) => String(old.id) === String(b.id)));
  const updatedBooks = [...newlyAdded, ...remainingBooks];
  saveStoredBooks(updatedBooks);

  const syncSummary = {
    firestoreConfigured: Boolean(isFirebaseConfigured() && db),
    attempted: 0,
    synced: 0,
    failed: 0,
    syncedIds: [],
    errors: []
  };

  if (isFirebaseConfigured() && db) {
    syncSummary.attempted = formattedBooks.length;
    await Promise.all(
      formattedBooks.map(async (b) => {
        try {
          await setDoc(doc(db, 'books', b.id), sanitizeForFirestore(b));
          syncSummary.synced += 1;
          syncSummary.syncedIds.push(b.id);
        } catch (err) {
          syncSummary.failed += 1;
          syncSummary.errors.push({
            id: b.id,
            message: `${err?.code ? `[${err.code}] ` : ''}${err?.message || 'Gagal menulis buku'}`
          });
        }
      })
    );
    if (syncSummary.failed > 0) {
      const failedSet = new Set(syncSummary.errors.map((e) => String(e.id)));
      const cached = getStoredBooks().map((b) => (failedSet.has(String(b.id)) ? { ...b, _pendingSync: true } : b));
      saveStoredBooks(cached);
      console.warn(`Peringatan sinkronisasi batch buku Firestore: ${syncSummary.failed}/${syncSummary.attempted} gagal.`, syncSummary.errors);
    }
  }

  return Object.assign(formattedBooks, { syncSummary });
}

/**
 * Pembaruan Metadata Koleksi
 */
export async function updateBibliografi(id, updatedFields) {
  const books = getStoredBooks();
  const activeLoans = readCachedActiveLoans();
  const cleanId = String(id);
  const idx = books.findIndex((b) => String(b.id) === cleanId);
  const baseRecord = idx >= 0 ? books[idx] : { id: cleanId };

  const normalizedPatch =
    updatedFields && updatedFields.salin !== undefined && updatedFields.total_eksemplar === undefined
      ? { ...updatedFields, total_eksemplar: updatedFields.salin }
      : updatedFields;

  const merged = {
    ...baseRecord,
    ...normalizedPatch,
    id: baseRecord.id,
    updatedAt: new Date().toISOString()
  };
  const updated = normalizeCollectionRecord(merged, { activeLoans });

  if (isFirebaseConfigured() && db) {
    try {
      await updateDoc(doc(db, 'books', cleanId), sanitizeForFirestore(updated));
    } catch (err) {
      const code = err?.code || '';
      const msg = `${code ? `[${code}] ` : ''}${err?.message || 'Gagal memperbarui buku di Firestore'}`;
      console.error('Gagal update buku di Firestore:', msg, err);
      throw Object.assign(new Error(msg), { code });
    }
  }

  if (idx >= 0) {
    books[idx] = updated;
  } else {
    books.unshift(updated);
  }
  saveStoredBooks(books);

  return updated;
}

/**
 * Hapus Bibliografi Buku di Cloud Firestore & Cache Lokal
 * Tidak menyembunyikan error Firestore dan mengembalikan ringkasan hasil penghapusan.
 */
export async function deleteBibliografi(idsToDelete) {
  const rawList = Array.isArray(idsToDelete) ? idsToDelete : [idsToDelete];
  const cleanIds = [...new Set(rawList.map((id) => String(id || '').trim()).filter(Boolean))];
  const books = getStoredBooks();

  const syncSummary = {
    firestoreConfigured: Boolean(isFirebaseConfigured() && db),
    attempted: cleanIds.length,
    deleted: 0,
    failed: 0,
    deletedIds: [],
    errors: []
  };

  if (cleanIds.length === 0) {
    return Object.assign(books, { syncSummary });
  }

  if (isFirebaseConfigured() && db) {
    const results = await Promise.allSettled(
      cleanIds.map(async (id) => {
        await deleteDoc(doc(db, 'books', id));
        return id;
      })
    );

    results.forEach((res, idx) => {
      const targetId = cleanIds[idx];
      if (res.status === 'fulfilled') {
        syncSummary.deleted += 1;
        syncSummary.deletedIds.push(targetId);
      } else {
        const err = res.reason;
        const code = err?.code || 'unknown';
        const message = `${code !== 'unknown' ? `[${code}] ` : ''}${err?.message || 'Gagal menghapus dokumen di Firestore'}`;
        syncSummary.failed += 1;
        syncSummary.errors.push({ id: targetId, code, message });
      }
    });

    const deletedSet = new Set(syncSummary.deletedIds);
    const remaining = books.filter((b) => !deletedSet.has(String(b.id)));
    saveStoredBooks(remaining);

    if (syncSummary.failed > 0) {
      const firstErr = syncSummary.errors[0];
      console.error('Gagal menghapus data di Firestore:', syncSummary.errors);
      const failureError = new Error(
        `Gagal menghapus ${syncSummary.failed}/${syncSummary.attempted} data di Firestore: ${firstErr.message}`
      );
      failureError.code = firstErr.code;
      failureError.syncSummary = syncSummary;
      throw failureError;
    }

    return Object.assign(remaining, { syncSummary });
  }

  const cleanSet = new Set(cleanIds);
  const filtered = books.filter((b) => !cleanSet.has(String(b.id)));
  syncSummary.deleted = cleanIds.length;
  syncSummary.deletedIds = cleanIds;
  saveStoredBooks(filtered);

  return Object.assign(filtered, { syncSummary });
}

/**
 * Listener Real-time Katalog Buku
 */
export function subscribeBooks(callback) {
  callback(getStoredBooks());

  if (!isFirebaseConfigured() || !db) return () => {};

  try {
    const colRef = collection(db, 'books');
    return onSnapshot(
      colRef,
      (snapshot) => {
        callback(resolveBooksSnapshot(snapshot));
      },
      (err) => {
        console.warn('Listener Firestore books error (mempertahankan cache lokal yang valid):', err);
      }
    );
  } catch (e) {
    return () => {};
  }
}

export function clearAllBooks() {
  saveStoredBooks([]);
  return [];
}
