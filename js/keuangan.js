(function () {
  const NAMA_BULAN = [
    "",
    "Januari",
    "Februari",
    "Maret",
    "April",
    "Mei",
    "Juni",
    "Juli",
    "Agustus",
    "September",
    "Oktober",
    "November",
    "Desember",
  ];

  const ALLOWED_DELETE_TABLES = new Set([
    "persepuluhan",
    "pembangunan",
    "janji_iman",
    "kas_umum",
  ]);

  const userEmailEl = document.getElementById("userEmail");
  const statusEl = document.getElementById("statusKeuangan");
  const logoutBtn = document.getElementById("logoutBtn");

  // Elemen Ringkasan Saldo & Rincian Masuk/Keluar
  const totalPersepuluhanCard = document.getElementById(
    "totalPersepuluhanCard",
  );
  const subPersepuluhanCard = document.getElementById("subPersepuluhanCard");

  const totalPembangunanCard = document.getElementById("totalPembangunanCard");
  const subPembangunanCard = document.getElementById("subPembangunanCard");

  const totalJanjiImanCard = document.getElementById("totalJanjiImanCard");
  const subJanjiImanCard = document.getElementById("subJanjiImanCard");

  const saldoKasUmumCard = document.getElementById("saldoKasUmumCard");
  const subKasUmumCard = document.getElementById("subKasUmumCard");

  // State Master
  let keluargaList = [];
  let keluargaMap = new Map(); // key: String(keluarga.id)
  let keluargaByKodeMap = new Map(); // key: normalized kode_kk
  let kodeKkInfoMap = new Map(); // key: normalized kode_kk (gabungan jemaat & keluarga)
  let kkByKepalaMap = new Map(); // key: lowercase nama_kepala_keluarga
  let jemaatList = [];
  let jemaatMap = new Map(); // key: String(jemaat.id)

  let dataPersepuluhan = [];
  let dataPembangunan = [];
  let dataJanjiIman = [];
  let dataKasUmum = [];

  function getClient() {
    if (
      window.GalileaAuth &&
      typeof window.GalileaAuth.getSupabaseClient === "function"
    ) {
      return window.GalileaAuth.getSupabaseClient();
    }
    if (typeof supabaseClient !== "undefined" && supabaseClient?.auth) {
      return supabaseClient;
    }
    if (typeof supabase !== "undefined" && supabase?.auth) {
      return supabase;
    }
    return null;
  }

  function normalizeText(value) {
    return String(value ?? "").trim();
  }

  function normalizeKey(value) {
    return normalizeText(value).toLowerCase();
  }

  function getLocalTodayString() {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  function formatRupiah(angka) {
    return new Intl.NumberFormat("id-ID", {
      style: "currency",
      currency: "IDR",
      maximumFractionDigits: 0,
    }).format(Number(angka) || 0);
  }

  function formatTanggalIndo(tglStr) {
    if (!tglStr) return "-";
    const parts = String(tglStr).split("-");
    if (parts.length !== 3) return tglStr;
    const [tahun, bulan, hari] = parts;
    const namaBulan = NAMA_BULAN[Number(bulan)] || bulan;
    return `${Number(hari)} ${namaBulan} ${tahun}`;
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function showMessage(el, text, isError = true) {
    if (!el) return;
    el.textContent = text;
    el.style.color = isError ? "#b91c1c" : "#15803d";
  }

  // Normalisasi jenis transaksi (data lama tanpa kolom jenis dianggap Pemasukan)
  function getJenisTransaksi(row) {
    return row?.jenis === "Pengeluaran" ? "Pengeluaran" : "Pemasukan";
  }

  function renderJenisBadgeHtml(row) {
    const jenis = getJenisTransaksi(row);
    const cls = jenis === "Pengeluaran" ? "badge-keluar" : "badge-masuk";
    return `<span class="${cls}">${escapeHtml(jenis)}</span>`;
  }

  function hitungRingkasanPos(rows) {
    let masuk = 0;
    let keluar = 0;
    rows.forEach((r) => {
      const nom = Number(r.nominal || 0);
      if (getJenisTransaksi(r) === "Pengeluaran") {
        keluar += nom;
      } else {
        masuk += nom;
      }
    });
    return { masuk, keluar, saldo: masuk - keluar };
  }

  // Helper kompatibel kolom baru (kode_kk, status_keluarga, nama_lengkap) & lama
  function getNamaJemaat(jemaat) {
    if (!jemaat) return "Tanpa Nama";
    return normalizeText(jemaat.nama_lengkap || jemaat.nama) || "Tanpa Nama";
  }

  function getStatusKeluarga(jemaat) {
    if (!jemaat) return "Anggota";
    return (
      normalizeText(
        jemaat.status_keluarga || jemaat.hubungan_keluarga || jemaat.hubungan,
      ) || "Anggota"
    );
  }

  function buildKodeKkInfoMap() {
    kodeKkInfoMap = new Map();
    kkByKepalaMap = new Map();

    // 1. Masukkan data dari tabel keluarga (jika ada)
    keluargaList.forEach((kk) => {
      const kode = normalizeText(kk.kode_kk);
      if (!kode) return;
      const info = {
        id: kk.id,
        kode_kk: kode,
        nama_kepala_keluarga:
          normalizeText(kk.nama_kepala_keluarga) || "Tanpa Nama",
        isKepala: false,
      };
      kodeKkInfoMap.set(kode, info);
    });

    // 2. Sinkronkan dengan kolom kode_kk, status_keluarga, & nama_kepala_keluarga dari tabel jemaat
    jemaatList.forEach((j) => {
      const kode = normalizeText(j.kode_kk);
      if (!kode) return;

      const nama = getNamaJemaat(j);
      const statusKey = normalizeKey(getStatusKeluarga(j));
      const isKepala = statusKey === "kepala keluarga";
      const namaKepalaKolom = normalizeText(j.nama_kepala_keluarga);
      const existing = kodeKkInfoMap.get(kode);
      const kkRow = keluargaByKodeMap.get(kode);

      let namaKepala = existing?.nama_kepala_keluarga || "";
      if (isKepala) {
        namaKepala = nama;
      } else if (!existing?.isKepala) {
        namaKepala = namaKepalaKolom || namaKepala || nama;
      }

      kodeKkInfoMap.set(kode, {
        id: existing?.id || kkRow?.id || j.keluarga_id || null,
        kode_kk: kode,
        nama_kepala_keluarga: namaKepala || "Tanpa Nama",
        isKepala: isKepala || Boolean(existing?.isKepala),
      });
    });

    // 3. Index tambahan berdasarkan nama kepala keluarga untuk fallback deteksi KK
    kodeKkInfoMap.forEach((info) => {
      const kepalaKey = normalizeKey(info.nama_kepala_keluarga);
      if (
        kepalaKey &&
        kepalaKey !== "tanpa nama" &&
        !kkByKepalaMap.has(kepalaKey)
      ) {
        kkByKepalaMap.set(kepalaKey, info);
      }
    });
  }

  function resolveKkFromJemaat(jemaat) {
    if (!jemaat) return null;

    const kode = normalizeText(jemaat.kode_kk);
    if (kode) {
      const info = kodeKkInfoMap.get(kode);
      if (info) return info;
      return {
        id: jemaat.keluarga_id || null,
        kode_kk: kode,
        nama_kepala_keluarga:
          normalizeText(jemaat.nama_kepala_keluarga) || getNamaJemaat(jemaat),
      };
    }

    if (jemaat.keluarga_id && keluargaMap.has(String(jemaat.keluarga_id))) {
      return keluargaMap.get(String(jemaat.keluarga_id));
    }

    // Fallback: cocokkan nama_kepala_keluarga jika kode_kk belum terisi di baris jemaat
    const kepalaKey = normalizeKey(jemaat.nama_kepala_keluarga);
    if (kepalaKey && kkByKepalaMap.has(kepalaKey)) {
      return kkByKepalaMap.get(kepalaKey);
    }

    if (normalizeKey(getStatusKeluarga(jemaat)) === "kepala keluarga") {
      const namaKey = normalizeKey(getNamaJemaat(jemaat));
      if (namaKey && kkByKepalaMap.has(namaKey)) {
        return kkByKepalaMap.get(namaKey);
      }
    }

    return null;
  }

  function resolveKkFromRow(keluargaId, jemaatId) {
    if (keluargaId && keluargaMap.has(String(keluargaId))) {
      return keluargaMap.get(String(keluargaId));
    }
    if (jemaatId) {
      const jemaat = jemaatMap.get(String(jemaatId));
      return resolveKkFromJemaat(jemaat);
    }
    return null;
  }

  function getKeluargaIdForInsert(jemaat) {
    if (!jemaat) return null;
    if (jemaat.keluarga_id) return jemaat.keluarga_id;
    const kk = resolveKkFromJemaat(jemaat);
    if (kk?.id) return kk.id;
    if (kk?.kode_kk && keluargaByKodeMap.has(kk.kode_kk)) {
      return keluargaByKodeMap.get(kk.kode_kk).id;
    }
    return null;
  }

  function setDefaultDates() {
    const now = new Date();
    const todayStr = getLocalTodayString();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth() + 1;

    [
      "persTanggalInput",
      "pembTanggalInput",
      "janjiTanggalInput",
      "kasTanggalInput",
    ].forEach((id) => {
      const el = document.getElementById(id);
      if (el && !el.value) el.value = todayStr;
    });

    ["persTahunInput", "janjiTahunInput"].forEach((id) => {
      const el = document.getElementById(id);
      if (el && !el.value) el.value = currentYear;
    });

    const persBulanSelect = document.getElementById("persBulanSelect");
    if (persBulanSelect) persBulanSelect.value = String(currentMonth);
  }

  function setupTabs() {
    const tabBtns = document.querySelectorAll(".tab-btn");
    const tabPanels = document.querySelectorAll(".tab-panel");

    tabBtns.forEach((btn) => {
      btn.addEventListener("click", function () {
        const targetId = btn.getAttribute("data-tab");

        tabBtns.forEach((b) => b.classList.remove("active"));
        tabPanels.forEach((p) => p.classList.remove("active"));

        btn.classList.add("active");
        const panel = document.getElementById(targetId);
        if (panel) panel.classList.add("active");
      });
    });
  }

  // Toggle otomatis tampilan form Pemasukan vs Pengeluaran
  function setupJenisToggle({
    jenisSelectId,
    penyetorWrapId,
    jemaatSelectId,
    kkInfoId,
    tanggalLabelId,
    ketLabelId,
    ketInputId,
    placeholderMasuk,
    placeholderKeluar,
  }) {
    const jenisEl = document.getElementById(jenisSelectId);
    const wrapEl = document.getElementById(penyetorWrapId);
    const jemaatEl = document.getElementById(jemaatSelectId);
    const kkInfoEl = document.getElementById(kkInfoId);
    const tglLabelEl = document.getElementById(tanggalLabelId);
    const ketLabelEl = document.getElementById(ketLabelId);
    const ketInputEl = document.getElementById(ketInputId);

    if (!jenisEl) return () => {};

    function applyState() {
      const isKeluar = jenisEl.value === "Pengeluaran";

      if (wrapEl) {
        wrapEl.style.display = isKeluar ? "none" : "block";
      }
      if (jemaatEl) {
        jemaatEl.required = !isKeluar;
        if (isKeluar) {
          jemaatEl.value = "";
          updateKkDetectionBox("", kkInfoEl);
        }
      }
      if (tglLabelEl) {
        tglLabelEl.textContent = isKeluar
          ? "Tanggal Pengeluaran"
          : "Tanggal Setor";
      }
      if (ketLabelEl) {
        ketLabelEl.textContent = isKeluar
          ? "Keterangan / Tujuan Pengeluaran (Wajib)"
          : "Keterangan (Opsional)";
      }
      if (ketInputEl) {
        ketInputEl.required = isKeluar;
        ketInputEl.placeholder = isKeluar
          ? placeholderKeluar
          : placeholderMasuk;
      }
    }

    jenisEl.addEventListener("change", applyState);
    applyState();
    return applyState;
  }

  function updateKkDetectionBox(jemaatIdStr, infoBoxEl) {
    if (!infoBoxEl) return;
    if (!jemaatIdStr) {
      infoBoxEl.className = "kk-detect-box warning";
      infoBoxEl.textContent =
        "Pilih nama penyetor untuk mendeteksi kode KK secara otomatis.";
      return;
    }

    const jemaat = jemaatMap.get(String(jemaatIdStr));
    if (!jemaat) {
      infoBoxEl.className = "kk-detect-box warning";
      infoBoxEl.textContent = "Data jemaat tidak ditemukan.";
      return;
    }

    const nama = getNamaJemaat(jemaat);
    const status = getStatusKeluarga(jemaat);
    const kk = resolveKkFromJemaat(jemaat);

    if (kk) {
      infoBoxEl.className = "kk-detect-box";
      infoBoxEl.textContent = `Terdeteksi Otomatis: ${kk.kode_kk} — Kel. ${kk.nama_kepala_keluarga} (Penyetor: ${nama} / ${status})`;
    } else {
      infoBoxEl.className = "kk-detect-box warning";
      infoBoxEl.textContent = `Perhatian: ${nama} belum memiliki kode KK di menu Data Jemaat.`;
    }
  }

  function renderKkBadgeHtml(keluargaId, jemaatId, jenis) {
    if (jenis === "Pengeluaran" && !keluargaId && !jemaatId) {
      return `<span class="sub-info">Pengeluaran Kas</span>`;
    }
    const kk = resolveKkFromRow(keluargaId, jemaatId);
    if (!kk) {
      return `<span class="sub-info">Tanpa KK</span>`;
    }
    return `<span class="badge-kk">${escapeHtml(kk.kode_kk)}</span>
            <span class="sub-info">Kel. ${escapeHtml(kk.nama_kepala_keluarga)}</span>`;
  }

  function renderPenyetorHtml(jemaatId, jenis) {
    if (jenis === "Pengeluaran" && !jemaatId) {
      return `<span class="sub-info">-</span>`;
    }
    const jemaat = jemaatId ? jemaatMap.get(String(jemaatId)) : null;
    if (!jemaat) return "-";
    return `<strong>${escapeHtml(getNamaJemaat(jemaat))}</strong>
            <span class="sub-info">${escapeHtml(getStatusKeluarga(jemaat))}</span>`;
  }

  function getNamaJemaatPolos(jemaatId) {
    const jemaat = jemaatId ? jemaatMap.get(String(jemaatId)) : null;
    return jemaat ? getNamaJemaat(jemaat) : "";
  }

  function populateDropdowns() {
    const jemaatOptions = jemaatList
      .map((j) => {
        const nama = getNamaJemaat(j);
        const status = getStatusKeluarga(j);
        const kk = resolveKkFromJemaat(j);
        const labelKk = kk
          ? `${kk.kode_kk} - Kel. ${kk.nama_kepala_keluarga}`
          : "Belum ada KK";
        return `<option value="${escapeHtml(j.id)}">${escapeHtml(nama)} (${escapeHtml(
          status,
        )} | ${escapeHtml(labelKk)})</option>`;
      })
      .join("");

    ["persJemaatSelect", "pembJemaatSelect", "janjiJemaatSelect"].forEach(
      (selectId) => {
        const el = document.getElementById(selectId);
        if (el) {
          el.innerHTML =
            `<option value="">-- Pilih Nama Penyetor --</option>` +
            jemaatOptions;
        }
      },
    );
  }

  function updateSummaryCards() {
    const pers = hitungRingkasanPos(dataPersepuluhan);
    const pemb = hitungRingkasanPos(dataPembangunan);
    const janji = hitungRingkasanPos(dataJanjiIman);
    const kas = hitungRingkasanPos(dataKasUmum);

    if (totalPersepuluhanCard)
      totalPersepuluhanCard.textContent = formatRupiah(pers.saldo);
    if (subPersepuluhanCard)
      subPersepuluhanCard.textContent = `Masuk: ${formatRupiah(pers.masuk)} | Keluar: ${formatRupiah(pers.keluar)}`;

    if (totalPembangunanCard)
      totalPembangunanCard.textContent = formatRupiah(pemb.saldo);
    if (subPembangunanCard)
      subPembangunanCard.textContent = `Masuk: ${formatRupiah(pemb.masuk)} | Keluar: ${formatRupiah(pemb.keluar)}`;

    if (totalJanjiImanCard)
      totalJanjiImanCard.textContent = formatRupiah(janji.saldo);
    if (subJanjiImanCard)
      subJanjiImanCard.textContent = `Masuk: ${formatRupiah(janji.masuk)} | Keluar: ${formatRupiah(janji.keluar)}`;

    if (saldoKasUmumCard)
      saldoKasUmumCard.textContent = formatRupiah(kas.saldo);
    if (subKasUmumCard)
      subKasUmumCard.textContent = `Masuk: ${formatRupiah(kas.masuk)} | Keluar: ${formatRupiah(kas.keluar)}`;
  }

  // TAB 1: PERSEPULUHAN (8 KOLOM)
  function renderPersepuluhanTable() {
    const tbody = document.getElementById("tbodyPersepuluhan");
    if (!tbody) return;

    if (dataPersepuluhan.length === 0) {
      tbody.innerHTML =
        '<tr><td colspan="8">Belum ada transaksi persepuluhan.</td></tr>';
      return;
    }

    tbody.innerHTML = dataPersepuluhan
      .map((row) => {
        const jenis = getJenisTransaksi(row);
        const namaPenyetor = getNamaJemaatPolos(row.jemaat_id);
        const labelHapus =
          jenis === "Pengeluaran"
            ? `Pengeluaran Persepuluhan - ${row.keterangan || ""} (${formatRupiah(row.nominal)})`
            : namaPenyetor
              ? `Persepuluhan ${namaPenyetor} (${formatRupiah(row.nominal)})`
              : `Persepuluhan (${formatRupiah(row.nominal)})`;

        return `
        <tr>
          <td>${escapeHtml(row.tanggal)}</td>
          <td>${renderJenisBadgeHtml(row)}</td>
          <td>${renderKkBadgeHtml(row.keluarga_id, row.jemaat_id, jenis)}</td>
          <td>${renderPenyetorHtml(row.jemaat_id, jenis)}</td>
          <td>${escapeHtml(NAMA_BULAN[row.bulan] || row.bulan)} ${escapeHtml(row.tahun)}</td>
          <td><strong>${formatRupiah(row.nominal)}</strong></td>
          <td>${escapeHtml(row.keterangan || "-")}</td>
          <td>
            <button
              type="button"
              class="btn-hapus-transaksi"
              data-table="persepuluhan"
              data-id="${escapeHtml(row.id)}"
              data-info="${escapeHtml(labelHapus)}"
            >Hapus</button>
          </td>
        </tr>
      `;
      })
      .join("");
  }

  // TAB 2: PEMBANGUNAN (REKAP 4 KOLOM + RIWAYAT 7 KOLOM)
  function renderPembangunanTables() {
    const tbodyRiwayat = document.getElementById("tbodyPembangunan");
    const tbodyRekap = document.getElementById("tbodyRekapPembangunan");

    if (tbodyRiwayat) {
      if (dataPembangunan.length === 0) {
        tbodyRiwayat.innerHTML =
          '<tr><td colspan="7">Belum ada transaksi dana pembangunan.</td></tr>';
      } else {
        tbodyRiwayat.innerHTML = dataPembangunan
          .map((row) => {
            const jenis = getJenisTransaksi(row);
            const namaPenyetor = getNamaJemaatPolos(row.jemaat_id);
            const labelHapus =
              jenis === "Pengeluaran"
                ? `Pengeluaran Pembangunan - ${row.keterangan || ""} (${formatRupiah(row.nominal)})`
                : namaPenyetor
                  ? `Pembangunan ${namaPenyetor} (${formatRupiah(row.nominal)})`
                  : `Pembangunan (${formatRupiah(row.nominal)})`;

            return `
            <tr>
              <td>${escapeHtml(row.tanggal)}</td>
              <td>${renderJenisBadgeHtml(row)}</td>
              <td>${renderKkBadgeHtml(row.keluarga_id, row.jemaat_id, jenis)}</td>
              <td>${renderPenyetorHtml(row.jemaat_id, jenis)}</td>
              <td><strong>${formatRupiah(row.nominal)}</strong></td>
              <td>${escapeHtml(row.keterangan || "-")}</td>
              <td>
                <button
                  type="button"
                  class="btn-hapus-transaksi"
                  data-table="pembangunan"
                  data-id="${escapeHtml(row.id)}"
                  data-info="${escapeHtml(labelHapus)}"
                >Hapus</button>
              </td>
            </tr>
          `;
          })
          .join("");
      }
    }

    // Rekap Pembangunan per KK hanya menghitung Pemasukan
    if (tbodyRekap) {
      const rekapMap = new Map();
      dataPembangunan
        .filter((row) => getJenisTransaksi(row) === "Pemasukan")
        .forEach((row) => {
          const kk = resolveKkFromRow(row.keluarga_id, row.jemaat_id);
          const key = kk?.kode_kk || row.keluarga_id || "NO_KK";
          const prev = rekapMap.get(key) || { kk, count: 0, total: 0 };
          prev.count += 1;
          prev.total += Number(row.nominal || 0);
          if (!prev.kk && kk) prev.kk = kk;
          rekapMap.set(key, prev);
        });

      if (rekapMap.size === 0) {
        tbodyRekap.innerHTML =
          '<tr><td colspan="4">Belum ada rekap setoran pembangunan per KK.</td></tr>';
      } else {
        const listRekap = Array.from(rekapMap.values()).sort(
          (a, b) => b.total - a.total,
        );
        tbodyRekap.innerHTML = listRekap
          .map((stat) => {
            const kk = stat.kk;
            return `
              <tr>
                <td>${
                  kk
                    ? `<span class="badge-kk">${escapeHtml(kk.kode_kk)}</span>`
                    : `<span class="sub-info">Tanpa KK</span>`
                }</td>
                <td>${kk ? escapeHtml(kk.nama_kepala_keluarga) : "Belum Terkelompok"}</td>
                <td>${stat.count}x setor</td>
                <td><strong>${formatRupiah(stat.total)}</strong></td>
              </tr>
            `;
          })
          .join("");
      }
    }
  }

  // TAB 3: JANJI IMAN SUKARELA (REKAP 4 KOLOM + RIWAYAT 8 KOLOM)
  function renderJanjiImanTables() {
    const tbodyRekap = document.getElementById("tbodyRekapJanji");
    const tbodyRiwayat = document.getElementById("tbodyRiwayatJanji");

    // 1. Rekap Persembahan Janji Iman (Hanya Pemasukan, per Jemaat)
    // Kolom: Jemaat | Total Terkumpul | Frekuensi | Terakhir Memberi
    if (tbodyRekap) {
      const rekapMap = new Map();

      dataJanjiIman
        .filter((row) => getJenisTransaksi(row) === "Pemasukan")
        .forEach((row) => {
          const jemaat = row.jemaat_id
            ? jemaatMap.get(String(row.jemaat_id))
            : null;
          const kk = resolveKkFromRow(row.keluarga_id, row.jemaat_id);
          const key = row.jemaat_id
            ? `JEMAAT_${row.jemaat_id}`
            : kk?.kode_kk
              ? `KK_${kk.kode_kk}`
              : "ANONIM";

          const prev = rekapMap.get(key) || {
            jemaat,
            kk,
            total: 0,
            frekuensi: 0,
            terakhir: "",
          };

          prev.total += Number(row.nominal || 0);
          prev.frekuensi += 1;
          if (row.tanggal && (!prev.terakhir || row.tanggal > prev.terakhir)) {
            prev.terakhir = row.tanggal;
          }
          if (!prev.jemaat && jemaat) prev.jemaat = jemaat;
          if (!prev.kk && kk) prev.kk = kk;

          rekapMap.set(key, prev);
        });

      if (rekapMap.size === 0) {
        tbodyRekap.innerHTML =
          '<tr><td colspan="4">Belum ada persembahan janji iman.</td></tr>';
      } else {
        const sortedRekap = Array.from(rekapMap.values()).sort(
          (a, b) => b.total - a.total,
        );

        tbodyRekap.innerHTML = sortedRekap
          .map((item) => {
            const namaUtama = item.jemaat
              ? getNamaJemaat(item.jemaat)
              : item.kk
                ? `Kel. ${item.kk.nama_kepala_keluarga}`
                : "Tanpa Nama";

            const subLabel = item.kk
              ? `${item.kk.kode_kk} — Kel. ${item.kk.nama_kepala_keluarga}`
              : item.jemaat
                ? getStatusKeluarga(item.jemaat)
                : "";

            return `
              <tr>
                <td>
                  <strong>${escapeHtml(namaUtama)}</strong>
                  ${subLabel ? `<span class="sub-info">${escapeHtml(subLabel)}</span>` : ""}
                </td>
                <td><strong>${formatRupiah(item.total)}</strong></td>
                <td>${item.frekuensi}x</td>
                <td>${escapeHtml(formatTanggalIndo(item.terakhir))}</td>
              </tr>
            `;
          })
          .join("");
      }
    }

    // 2. Riwayat Transaksi Janji Iman (8 Kolom)
    if (tbodyRiwayat) {
      if (dataJanjiIman.length === 0) {
        tbodyRiwayat.innerHTML =
          '<tr><td colspan="8">Belum ada transaksi janji iman.</td></tr>';
      } else {
        tbodyRiwayat.innerHTML = dataJanjiIman
          .map((row) => {
            const jenis = getJenisTransaksi(row);
            const namaPenyetor = getNamaJemaatPolos(row.jemaat_id);
            const labelHapus =
              jenis === "Pengeluaran"
                ? `Pengeluaran Janji Iman - ${row.keterangan || ""} (${formatRupiah(row.nominal)})`
                : namaPenyetor
                  ? `Janji Iman ${namaPenyetor} (${formatRupiah(row.nominal)})`
                  : `Janji Iman (${formatRupiah(row.nominal)})`;

            return `
            <tr>
              <td>${escapeHtml(row.tanggal)}</td>
              <td>${renderJenisBadgeHtml(row)}</td>
              <td>${renderKkBadgeHtml(row.keluarga_id, row.jemaat_id, jenis)}</td>
              <td>${renderPenyetorHtml(row.jemaat_id, jenis)}</td>
              <td>${escapeHtml(row.tahun || "-")}</td>
              <td><strong>${formatRupiah(row.nominal)}</strong></td>
              <td>${escapeHtml(row.keterangan || "-")}</td>
              <td>
                <button
                  type="button"
                  class="btn-hapus-transaksi"
                  data-table="janji_iman"
                  data-id="${escapeHtml(row.id)}"
                  data-info="${escapeHtml(labelHapus)}"
                >Hapus</button>
              </td>
            </tr>
          `;
          })
          .join("");
      }
    }
  }

  // TAB 4: KAS UMUM (6 KOLOM)
  function renderKasUmumTable() {
    const tbody = document.getElementById("tbodyKasUmum");
    if (!tbody) return;

    if (dataKasUmum.length === 0) {
      tbody.innerHTML =
        '<tr><td colspan="6">Belum ada transaksi kas umum.</td></tr>';
      return;
    }

    tbody.innerHTML = dataKasUmum
      .map((row) => {
        const infoKas = row.keterangan
          ? `${row.kategori} - ${row.keterangan} (${formatRupiah(row.nominal)})`
          : `${row.kategori} (${formatRupiah(row.nominal)})`;

        return `
        <tr>
          <td>${escapeHtml(row.tanggal)}</td>
          <td>${renderJenisBadgeHtml(row)}</td>
          <td>${escapeHtml(row.kategori)}</td>
          <td><strong>${formatRupiah(row.nominal)}</strong></td>
          <td>${escapeHtml(row.keterangan || "-")}</td>
          <td>
            <button
              type="button"
              class="btn-hapus-transaksi"
              data-table="kas_umum"
              data-id="${escapeHtml(row.id)}"
              data-info="${escapeHtml(infoKas)}"
            >Hapus</button>
          </td>
        </tr>
      `;
      })
      .join("");
  }

  async function loadAllData(client) {
    const [resKk, resJemaat, resPers, resPemb, resJanji, resKas] =
      await Promise.all([
        client
          .from("keluarga")
          .select("id, kode_kk, nama_kepala_keluarga")
          .order("kode_kk"),
        client.from("jemaat").select("*"),
        client
          .from("persepuluhan")
          .select("*")
          .order("tanggal", { ascending: false }),
        client
          .from("pembangunan")
          .select("*")
          .order("tanggal", { ascending: false }),
        client
          .from("janji_iman")
          .select("*")
          .order("tanggal", { ascending: false }),
        client
          .from("kas_umum")
          .select("*")
          .order("tanggal", { ascending: false }),
      ]);

    if (resJemaat.error) {
      console.error("Gagal memuat data jemaat:", resJemaat.error);
    }

    keluargaList = resKk.data || [];
    keluargaMap = new Map(keluargaList.map((k) => [String(k.id), k]));
    keluargaByKodeMap = new Map(
      keluargaList
        .filter((k) => normalizeText(k.kode_kk))
        .map((k) => [normalizeText(k.kode_kk), k]),
    );

    jemaatList = (resJemaat.data || []).sort((a, b) =>
      getNamaJemaat(a).localeCompare(getNamaJemaat(b), "id"),
    );
    jemaatMap = new Map(jemaatList.map((j) => [String(j.id), j]));

    buildKodeKkInfoMap();

    dataPersepuluhan = resPers.data || [];
    dataPembangunan = resPemb.data || [];
    dataJanjiIman = resJanji.data || [];
    dataKasUmum = resKas.data || [];

    populateDropdowns();
    updateSummaryCards();
    renderPersepuluhanTable();
    renderPembangunanTables();
    renderJanjiImanTables();
    renderKasUmumTable();
  }

  async function init() {
    const client = getClient();
    if (!client) {
      if (statusEl) statusEl.textContent = "Klien Supabase belum siap.";
      return;
    }

    const { data, error } = await client.auth.getSession();
    if (error || !data?.session) {
      window.location.href = "../index.html";
      return;
    }

    if (userEmailEl) {
      userEmailEl.textContent = data.session.user.email || "Pengurus Aktif";
    }
    if (statusEl) {
      statusEl.textContent =
        "Pencatatan Masuk & Keluar serta deteksi KK otomatis aktif di semua pos.";
    }

    if (logoutBtn) {
      logoutBtn.addEventListener("click", async function () {
        logoutBtn.disabled = true;
        await client.auth.signOut();
        window.location.href = "../index.html";
      });
    }

    setDefaultDates();
    setupTabs();

    // Setup toggle Pemasukan/Pengeluaran untuk Tab 1, 2, dan 3
    const refreshPersToggle = setupJenisToggle({
      jenisSelectId: "persJenisSelect",
      penyetorWrapId: "persPenyetorWrap",
      jemaatSelectId: "persJemaatSelect",
      kkInfoId: "persKkInfo",
      tanggalLabelId: "persTanggalLabel",
      ketLabelId: "persKetLabel",
      ketInputId: "persKetInput",
      placeholderMasuk: "Contoh: Transfer via perwakilan anak pertama",
      placeholderKeluar: "Contoh: Penyaluran persepuluhan ke BPD / diakonia",
    });

    const refreshPembToggle = setupJenisToggle({
      jenisSelectId: "pembJenisSelect",
      penyetorWrapId: "pembPenyetorWrap",
      jemaatSelectId: "pembJemaatSelect",
      kkInfoId: "pembKkInfo",
      tanggalLabelId: "pembTanggalLabel",
      ketLabelId: "pembKetLabel",
      ketInputId: "pembKetInput",
      placeholderMasuk: "Contoh: Sumbangan renovasi gedung",
      placeholderKeluar: "Contoh: Belanja semen & pasir 10 sak",
    });

    const refreshJanjiToggle = setupJenisToggle({
      jenisSelectId: "janjiJenisSelect",
      penyetorWrapId: "janjiPenyetorWrap",
      jemaatSelectId: "janjiJemaatSelect",
      kkInfoId: "janjiKkInfo",
      tanggalLabelId: "janjiTanggalLabel",
      ketLabelId: "janjiKetLabel",
      ketInputId: "janjiKetInput",
      placeholderMasuk: "Contoh: Persembahan Janji Iman bulan ini",
      placeholderKeluar: "Contoh: Penyaluran dana misi / pelayanan",
    });

    // Deteksi KK Otomatis saat memilih nama penyetor
    const persJemaatSelect = document.getElementById("persJemaatSelect");
    const persKkInfo = document.getElementById("persKkInfo");
    if (persJemaatSelect) {
      persJemaatSelect.addEventListener("change", () =>
        updateKkDetectionBox(persJemaatSelect.value, persKkInfo),
      );
    }

    const pembJemaatSelect = document.getElementById("pembJemaatSelect");
    const pembKkInfo = document.getElementById("pembKkInfo");
    if (pembJemaatSelect) {
      pembJemaatSelect.addEventListener("change", () =>
        updateKkDetectionBox(pembJemaatSelect.value, pembKkInfo),
      );
    }

    const janjiJemaatSelect = document.getElementById("janjiJemaatSelect");
    const janjiKkInfo = document.getElementById("janjiKkInfo");
    if (janjiJemaatSelect) {
      janjiJemaatSelect.addEventListener("change", () =>
        updateKkDetectionBox(janjiJemaatSelect.value, janjiKkInfo),
      );
    }

    // Submit 1: Persepuluhan (Masuk & Keluar)
    const formPersepuluhan = document.getElementById("formPersepuluhan");
    const msgPersepuluhan = document.getElementById("msgPersepuluhan");
    if (formPersepuluhan) {
      formPersepuluhan.addEventListener("submit", async function (e) {
        e.preventDefault();
        const jenis =
          document.getElementById("persJenisSelect")?.value || "Pemasukan";
        const isKeluar = jenis === "Pengeluaran";
        const jemaat = isKeluar
          ? null
          : jemaatMap.get(String(persJemaatSelect?.value || ""));
        const nominal = Number(
          document.getElementById("persNominalInput")?.value || 0,
        );

        if (!isKeluar && !jemaat) {
          showMessage(msgPersepuluhan, "Silakan pilih nama penyetor dulu.");
          return;
        }
        if (!Number.isFinite(nominal) || nominal <= 0) {
          showMessage(msgPersepuluhan, "Nominal harus lebih dari 0.");
          return;
        }

        const btn = document.getElementById("btnSimpanPers");
        if (btn) btn.disabled = true;

        try {
          const { error: insErr } = await client.from("persepuluhan").insert([
            {
              jenis,
              jemaat_id: jemaat ? jemaat.id : null,
              keluarga_id: jemaat ? getKeluargaIdForInsert(jemaat) : null,
              bulan: Number(document.getElementById("persBulanSelect").value),
              tahun: Number(document.getElementById("persTahunInput").value),
              nominal,
              tanggal: document.getElementById("persTanggalInput").value,
              keterangan:
                document.getElementById("persKetInput").value.trim() || null,
            },
          ]);

          if (insErr) {
            showMessage(msgPersepuluhan, "Gagal menyimpan: " + insErr.message);
            return;
          }

          document.getElementById("persNominalInput").value = "";
          document.getElementById("persKetInput").value = "";
          showMessage(
            msgPersepuluhan,
            isKeluar
              ? "Pengeluaran persepuluhan berhasil dicatat."
              : "Setoran persepuluhan berhasil dicatat.",
            false,
          );
          await loadAllData(client);
          refreshPersToggle();
          updateKkDetectionBox("", persKkInfo);
        } finally {
          if (btn) btn.disabled = false;
        }
      });
    }

    // Submit 2: Pembangunan (Masuk & Keluar)
    const formPembangunan = document.getElementById("formPembangunan");
    const msgPembangunan = document.getElementById("msgPembangunan");
    if (formPembangunan) {
      formPembangunan.addEventListener("submit", async function (e) {
        e.preventDefault();
        const jenis =
          document.getElementById("pembJenisSelect")?.value || "Pemasukan";
        const isKeluar = jenis === "Pengeluaran";
        const jemaat = isKeluar
          ? null
          : jemaatMap.get(String(pembJemaatSelect?.value || ""));
        const nominal = Number(
          document.getElementById("pembNominalInput")?.value || 0,
        );

        if (!isKeluar && !jemaat) {
          showMessage(msgPembangunan, "Silakan pilih nama penyetor dulu.");
          return;
        }
        if (!Number.isFinite(nominal) || nominal <= 0) {
          showMessage(msgPembangunan, "Nominal harus lebih dari 0.");
          return;
        }

        const btn = document.getElementById("btnSimpanPemb");
        if (btn) btn.disabled = true;

        try {
          const { error: insErr } = await client.from("pembangunan").insert([
            {
              jenis,
              jemaat_id: jemaat ? jemaat.id : null,
              keluarga_id: jemaat ? getKeluargaIdForInsert(jemaat) : null,
              nominal,
              tanggal: document.getElementById("pembTanggalInput").value,
              keterangan:
                document.getElementById("pembKetInput").value.trim() || null,
            },
          ]);

          if (insErr) {
            showMessage(msgPembangunan, "Gagal menyimpan: " + insErr.message);
            return;
          }

          document.getElementById("pembNominalInput").value = "";
          document.getElementById("pembKetInput").value = "";
          showMessage(
            msgPembangunan,
            isKeluar
              ? "Pengeluaran dana pembangunan berhasil dicatat."
              : "Setoran dana pembangunan berhasil dicatat.",
            false,
          );
          await loadAllData(client);
          refreshPembToggle();
          updateKkDetectionBox("", pembKkInfo);
        } finally {
          if (btn) btn.disabled = false;
        }
      });
    }

    // Submit 3: Janji Iman Sukarela (Masuk & Keluar)
    // Submit 3: Janji Iman Sukarela (Masuk & Keluar)
    const formJanjiIman =
      document.getElementById("formJanjiIman") ||
      document.getElementById("formSetorJanji");
    const msgJanjiIman =
      document.getElementById("msgJanjiIman") ||
      document.getElementById("msgSetorJanji");
    if (formJanjiIman) {
      formJanjiIman.addEventListener("submit", async function (e) {
        e.preventDefault();
        const jenis =
          document.getElementById("janjiJenisSelect")?.value || "Pemasukan";
        const isKeluar = jenis === "Pengeluaran";
        const jemaat = isKeluar
          ? null
          : jemaatMap.get(String(janjiJemaatSelect?.value || ""));
        const nominal = Number(
          document.getElementById("janjiNominalInput")?.value || 0,
        );

        if (!isKeluar && !jemaat) {
          showMessage(msgJanjiIman, "Silakan pilih nama penyetor dulu.");
          return;
        }
        if (!Number.isFinite(nominal) || nominal <= 0) {
          showMessage(msgJanjiIman, "Nominal harus lebih dari 0.");
          return;
        }

        const btn = document.getElementById("btnSimpanJanji");
        if (btn) btn.disabled = true;

        try {
          const tahunEl = document.getElementById("janjiTahunInput");
          const tanggalVal = document.getElementById("janjiTanggalInput").value;
          const tahunVal = tahunEl?.value
            ? Number(tahunEl.value)
            : Number(String(tanggalVal).split("-")[0]) ||
              new Date().getFullYear();

          const { error: insErr } = await client.from("janji_iman").insert([
            {
              jenis,
              jemaat_id: jemaat ? jemaat.id : null,
              keluarga_id: jemaat ? getKeluargaIdForInsert(jemaat) : null,
              tahun: tahunVal,
              nominal,
              tanggal: tanggalVal,
              keterangan:
                document.getElementById("janjiKetInput").value.trim() || null,
            },
          ]);

          if (insErr) {
            showMessage(msgJanjiIman, "Gagal menyimpan: " + insErr.message);
            return;
          }

          document.getElementById("janjiNominalInput").value = "";
          document.getElementById("janjiKetInput").value = "";
          showMessage(
            msgJanjiIman,
            isKeluar
              ? "Pengeluaran janji iman berhasil dicatat."
              : "Persembahan janji iman berhasil dicatat.",
            false,
          );
          await loadAllData(client);
          refreshJanjiToggle();
          updateKkDetectionBox("", janjiKkInfo);
        } finally {
          if (btn) btn.disabled = false;
        }
      });
    }

    // Submit 4: Kas Umum (Masuk & Keluar)
    const formKasUmum = document.getElementById("formKasUmum");
    const msgKasUmum = document.getElementById("msgKasUmum");
    if (formKasUmum) {
      formKasUmum.addEventListener("submit", async function (e) {
        e.preventDefault();
        const jenis =
          document.getElementById("kasJenisSelect")?.value || "Pemasukan";
        const kategoriEl =
          document.getElementById("kasKategoriInput") ||
          document.getElementById("kasKategoriSelect");
        const kategori = normalizeText(kategoriEl?.value);
        const nominal = Number(
          document.getElementById("kasNominalInput")?.value || 0,
        );
        const tanggal = document.getElementById("kasTanggalInput")?.value || "";
        const keterangan =
          document.getElementById("kasKetInput")?.value.trim() || null;

        if (!kategori) {
          showMessage(msgKasUmum, "Kategori transaksi wajib diisi.");
          return;
        }
        if (!Number.isFinite(nominal) || nominal <= 0) {
          showMessage(msgKasUmum, "Nominal harus lebih dari 0.");
          return;
        }

        const btn = document.getElementById("btnSimpanKas");
        if (btn) btn.disabled = true;

        try {
          const { error: insErr } = await client.from("kas_umum").insert([
            {
              jenis,
              kategori,
              nominal,
              tanggal,
              keterangan,
            },
          ]);

          if (insErr) {
            showMessage(msgKasUmum, "Gagal menyimpan: " + insErr.message);
            return;
          }

          if (kategoriEl && kategoriEl.tagName === "INPUT") {
            kategoriEl.value = "";
          }
          document.getElementById("kasNominalInput").value = "";
          const ketEl = document.getElementById("kasKetInput");
          if (ketEl) ketEl.value = "";

          showMessage(
            msgKasUmum,
            `Transaksi ${jenis.toLowerCase()} kas umum berhasil dicatat.`,
            false,
          );
          await loadAllData(client);
        } finally {
          if (btn) btn.disabled = false;
        }
      });
    }

    // Event Delegation untuk Tombol Hapus di Semua Tabel Transaksi
    document.addEventListener("click", async function (e) {
      const btn = e.target.closest(".btn-hapus-transaksi");
      if (!btn) return;

      const tableName = btn.getAttribute("data-table");
      const rowId = btn.getAttribute("data-id");
      const infoText = btn.getAttribute("data-info") || "transaksi ini";

      if (!ALLOWED_DELETE_TABLES.has(tableName) || !rowId) return;

      const yakin = window.confirm(
        `Yakin ingin menghapus data:\n${infoText}\n\nData yang dihapus tidak bisa dikembalikan.`,
      );
      if (!yakin) return;

      const originalText = btn.textContent;
      btn.disabled = true;
      btn.textContent = "Menghapus...";

      try {
        const { error: delErr } = await client
          .from(tableName)
          .delete()
          .eq("id", rowId);

        if (delErr) {
          alert("Gagal menghapus transaksi: " + delErr.message);
          btn.disabled = false;
          btn.textContent = originalText;
          return;
        }

        if (statusEl) {
          statusEl.textContent = `Berhasil menghapus: ${infoText}`;
        }
        await loadAllData(client);
      } catch (err) {
        console.error("Error hapus transaksi:", err);
        alert("Terjadi kesalahan saat menghapus transaksi.");
        btn.disabled = false;
        btn.textContent = originalText;
      }
    });

    await loadAllData(client);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
