/**
 * ==============================================================================
 * LAYANAN DATA STAGING: AREA PEMENTASAN INTEGRASI BOT CRAWLING & OCR (GAP 1)
 * ==============================================================================
 * - Titik penyangga (buffer zone) untuk data yang dikirim bot Crawling & OCR.
 * - Memvalidasi & menormalisasi metadata multi-sumber melalui collectionService.
 * - Memfasilitasi kurasi Pustakawan (Review Raw JSON, klasifikasi, Setujui/Tolak).
 * - Data yang disetujui (Approved) diarahkan tepat ke koleksi 'books' atau 'academic_journals'.
 */

import { db, isFirebaseConfigured } from './firebase';
import {
  collection,
  doc,
  setDoc,
  getDocs,
  updateDoc,
  query,
  where
} from 'firebase/firestore';
import { addBibliografi } from './bookService';
import {
  COLLECTION_TYPES,
  buildDeduplicationIndex,
  findDuplicateMatch,
  isServerConfirmedEmptySnapshot,
  normalizeCollectionRecord,
  sanitizeForFirestore
} from './collectionService';

const LOCAL_STAGING_KEY = 'uim_digilib_staging_cache_v1';

/**
 * Mengambil cache staging lokal
 */
export function getLocalStagingCache() {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(LOCAL_STAGING_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    return [];
  }
}

/**
 * Menyimpan cache staging ke LocalStorage
 */
export function saveLocalStagingCache(items) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(LOCAL_STAGING_KEY, JSON.stringify(items));
  } catch (e) {}
}

/**
 * Ingestion: Menerima muatan data mentah dari bot Crawling atau OCR
 */
export async function ingestStagingData({ sumber = 'crawling', metadata, raw_json, catatan = '' }) {
  const stagingId = `stg-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const now = new Date().toISOString();

  const normalizedMeta = normalizeCollectionRecord({
    ...(metadata || {}),
    source: metadata?.source || metadata?.source_name || (sumber === 'ocr' ? 'OCR Scanner UIM' : 'Web Crawling')
  });

  const record = sanitizeForFirestore({
    id: stagingId,
    sumber, // 'crawling' | 'ocr' | 'external_api' | 'usulan_pemustaka'
    metadata: normalizedMeta,
    raw_json: raw_json || metadata?.raw_json || metadata,
    status: 'pending', // 'pending' | 'approved' | 'rejected'
    status_verifikasi: 'pending',
    catatan_kurasi: catatan || '',
    created_at: now
  });

  const current = getLocalStagingCache();
  current.unshift(record);
  saveLocalStagingCache(current);

  let firestoreSynced = false;
  let syncError = null;
  if (isFirebaseConfigured() && db) {
    try {
      await setDoc(doc(db, 'data_staging', stagingId), record);
      firestoreSynced = true;
    } catch (err) {
      syncError = `${err?.code ? `[${err.code}] ` : ''}${err?.message || 'Gagal sinkronisasi Firestore'}`;
      console.warn('Gagal menyimpan ke Firestore data_staging:', syncError, err);
    }
  }

  return { ...record, _syncStatus: { firestoreSynced, syncError } };
}

/**
 * Ingestion Banyak Data Sekaligus (Batch) ke Staging Area dengan normalisasi, raw_json asli & status sinkronisasi Firestore
 */
export async function ingestStagingDataBatch(itemsArray, { sumber = 'crawling', catatan = '' } = {}) {
  if (!Array.isArray(itemsArray) || itemsArray.length === 0) {
    return Object.assign([], {
      syncSummary: { firestoreConfigured: isFirebaseConfigured(), attempted: 0, synced: 0, failed: 0, errors: [] }
    });
  }
  const now = new Date().toISOString();
  const current = getLocalStagingCache();
  const dedupIndex = buildDeduplicationIndex(
    current.map((c) => c.metadata).filter(Boolean)
  );

  const records = [];
  itemsArray.forEach((rawItem, idx) => {
    const rawOriginal = rawItem?.raw_json || rawItem;
    const itemWithoutWrapper = rawItem && typeof rawItem === 'object'
      ? (() => {
          const copy = { ...rawItem };
          delete copy.raw_json;
          return copy;
        })()
      : {};

    const normalizedMeta = normalizeCollectionRecord(
      {
        ...itemWithoutWrapper,
        source:
          itemWithoutWrapper?.source ||
          itemWithoutWrapper?.source_name ||
          (sumber === 'ocr' ? 'OCR Scanner UIM' : 'Web Crawling')
      },
      { index: idx }
    );

    if (findDuplicateMatch(normalizedMeta, dedupIndex)) {
      return;
    }

    const stagingId = `stg-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 6)}`;
    records.push(
      sanitizeForFirestore({
        id: stagingId,
        sumber,
        metadata: normalizedMeta,
        raw_json: rawOriginal,
        status: 'pending',
        status_verifikasi: 'pending',
        catatan_kurasi: catatan || '',
        created_at: now
      })
    );

    if (normalizedMeta.doi) dedupIndex.set(`doi:${normalizedMeta.doi.toLowerCase()}`, normalizedMeta);
    if (normalizedMeta.isbn) dedupIndex.set(`isbn:${normalizedMeta.isbn.replace(/[^0-9Xx]/g, '').toLowerCase()}`, normalizedMeta);
  });

  if (records.length === 0) {
    return Object.assign([], {
      syncSummary: { firestoreConfigured: isFirebaseConfigured(), attempted: 0, synced: 0, failed: 0, errors: [] }
    });
  }

  const updated = [...records, ...current];
  saveLocalStagingCache(updated);

  const syncSummary = {
    firestoreConfigured: Boolean(isFirebaseConfigured() && db),
    attempted: 0,
    synced: 0,
    failed: 0,
    errors: []
  };

  if (isFirebaseConfigured() && db) {
    syncSummary.attempted = records.length;
    await Promise.all(
      records.map(async (rec) => {
        try {
          await setDoc(doc(db, 'data_staging', rec.id), rec);
          syncSummary.synced += 1;
        } catch (err) {
          syncSummary.failed += 1;
          const msg = `${err?.code ? `[${err.code}] ` : ''}${err?.message || 'Gagal menulis dokumen'}`;
          syncSummary.errors.push({ id: rec.id, message: msg });
        }
      })
    );
    if (syncSummary.failed > 0) {
      console.warn(
        `Peringatan sinkronisasi data_staging Firestore: ${syncSummary.failed}/${syncSummary.attempted} gagal.`,
        syncSummary.errors
      );
    }
  }

  return Object.assign(records, { syncSummary });
}

/**
 * Mengambil semua data staging berstatus 'pending'
 */
export async function fetchPendingStagingData() {
  if (!isFirebaseConfigured() || !db) {
    return Object.assign(
      getLocalStagingCache().filter((i) => (i.status || i.status_verifikasi) === 'pending'),
      { syncError: null }
    );
  }

  let syncError = null;
  try {
    const q = query(collection(db, 'data_staging'), where('status', '==', 'pending'));
    const snap = await getDocs(q);
    const firestoreItems = [];
    snap.forEach((d) => firestoreItems.push({ id: d.id, ...d.data() }));

    // Pertahankan hanya item lokal yang belum tersinkron ke Firestore (_pendingSync === true)
    const localPending = getLocalStagingCache().filter(
      (i) => i && i._pendingSync === true && (i.status || i.status_verifikasi) === 'pending'
    );
    const seenIds = new Set(firestoreItems.map((i) => i.id));
    const merged = [...firestoreItems];
    localPending.forEach((localItem) => {
      if (!seenIds.has(localItem.id)) merged.push(localItem);
    });

    if (merged.length > 0 || isServerConfirmedEmptySnapshot(snap)) {
      saveLocalStagingCache(merged);
    }
    return Object.assign(merged, { syncError: null });
  } catch (err) {
    syncError = `${err?.code ? `[${err.code}] ` : ''}${err?.message || 'Gagal mengambil data_staging dari Firestore'}`;
    console.warn('Gagal fetch data_staging:', syncError, err);
  }

  return Object.assign(
    getLocalStagingCache().filter((i) => (i.status || i.status_verifikasi) === 'pending'),
    { syncError }
  );
}

/**
 * Pustakawan Menyetujui Data Staging dan Memutasi ke Katalog Koleksi yang Tepat
 * sambil menjaga keaslian raw_json dan kepemilikan institusi asal.
 */
export async function approveStagingItem(stagingId, curatedData) {
  const now = new Date().toISOString();
  const current = getLocalStagingCache();
  const idx = current.findIndex((i) => i.id === stagingId);
  const baseMeta = idx >= 0 ? current[idx].metadata : {};
  const preservedRawJson = idx >= 0 ? current[idx].raw_json : curatedData?.raw_json;

  // Pertahankan kepemilikan institusi asal agar tidak tertimpa hanya karena kurator mengubah jenis_karya
  const preservedOwnership = {};
  if (typeof curatedData?.is_uim_owned === 'boolean') {
    preservedOwnership.is_uim_owned = curatedData.is_uim_owned;
  } else if (typeof baseMeta?.is_uim_owned === 'boolean') {
    preservedOwnership.is_uim_owned = baseMeta.is_uim_owned;
  }
  if (curatedData?.ownership_status || baseMeta?.ownership_status) {
    preservedOwnership.ownership_status = curatedData?.ownership_status || baseMeta?.ownership_status;
  }

  const merged = normalizeCollectionRecord({
    ...baseMeta,
    ...(curatedData || {}),
    ...preservedOwnership,
    manual_override: Boolean(curatedData?.jenis_karya && curatedData.jenis_karya !== COLLECTION_TYPES.PERLU_VERIFIKASI)
  });

  if (merged.jenis_karya === COLLECTION_TYPES.PERLU_VERIFIKASI) {
    throw new Error('Jenis koleksi masih bertanda "Perlu Verifikasi". Pilih jenis koleksi (Buku/Jurnal/Artikel/Skripsi) sebelum menyetujui.');
  }

  let promotedRecord;
  if (merged.jenis_karya === COLLECTION_TYPES.BUKU) {
    promotedRecord = await addBibliografi({
      ...merged,
      manual_override: true
    });
  } else {
    const { submitJournal } = await import('./journalService');
    promotedRecord = await submitJournal({
      ...merged,
      uploader_role: 'admin',
      uploader_nama: merged.is_uim_owned ? 'Kurator Pustakawan UIM' : (merged.owner_institution || 'Referensi Eksternal')
    });
  }

  if (idx >= 0) {
    current[idx].status = 'approved';
    current[idx].status_verifikasi = 'approved';
    current[idx].verified_at = now;
    current[idx].approved_at = now;
    current[idx].metadata = sanitizeForFirestore(merged);
    if (preservedRawJson) current[idx].raw_json = sanitizeForFirestore(preservedRawJson);
    saveLocalStagingCache(current);
  }

  let stagingSyncError = null;
  if (isFirebaseConfigured() && db) {
    try {
      await setDoc(
        doc(db, 'data_staging', stagingId),
        sanitizeForFirestore({
          id: stagingId,
          status: 'approved',
          status_verifikasi: 'approved',
          verified_at: now,
          approved_at: now,
          metadata: merged,
          ...(preservedRawJson ? { raw_json: preservedRawJson } : {}),
          promoted_book_id: promotedRecord.id
        }),
        { merge: true }
      );
    } catch (e) {
      stagingSyncError = `${e?.code ? `[${e.code}] ` : ''}${e?.message || 'Gagal memperbarui status staging di Firestore'}`;
      console.warn('Gagal memperbarui status approved di Firestore data_staging:', stagingSyncError, e);
    }
  }

  return { ...promotedRecord, stagingSyncError };
}

/**
 * Pustakawan Menolak Data Staging
 */
export async function rejectStagingItem(stagingId, reason = '') {
  const now = new Date().toISOString();

  const current = getLocalStagingCache();
  const idx = current.findIndex((i) => i.id === stagingId);
  if (idx >= 0) {
    current[idx].status = 'rejected';
    current[idx].status_verifikasi = 'rejected';
    current[idx].catatan_kurasi = reason;
    current[idx].verified_at = now;
    current[idx].rejected_at = now;
    saveLocalStagingCache(current);
  }

  let stagingSyncError = null;
  if (isFirebaseConfigured() && db) {
    try {
      await updateDoc(
        doc(db, 'data_staging', stagingId),
        sanitizeForFirestore({
          status: 'rejected',
          status_verifikasi: 'rejected',
          catatan_kurasi: reason,
          verified_at: now,
          rejected_at: now
        })
      );
    } catch (e) {
      stagingSyncError = `${e?.code ? `[${e.code}] ` : ''}${e?.message || 'Gagal menolak staging di Firestore'}`;
      console.warn('Gagal memperbarui status rejected di Firestore data_staging:', stagingSyncError, e);
    }
  }

  return { ok: true, stagingSyncError };
}
