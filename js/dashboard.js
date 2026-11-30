(function () {
  // Tempel Production URL Webhook n8n khusus analisis AI di sini setelah workflow n8n aktif
  const N8N_ANALISIS_WEBHOOK_URL = "";

  const userEmailEl = document.getElementById("userEmail");
  const statusEl = document.getElementById("statusDashboard");
  const logoutBtn = document.getElementById("logoutBtn");

  let ringkasanKeuanganTerakhir = null;
  let sedangMemuat = false;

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

  function formatRupiah(angka) {
    return new Intl.NumberFormat("id-ID", {
      style: "currency",
      currency: "IDR",
      maximumFractionDigits: 0,
    }).format(parseNominal(angka));
  }

  function parseNominal(value) {
    const num = Number(value);
    return Number.isFinite(num) ? num : 0;
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function normalisasiJenis(jenis) {
    const teks = String(jenis || "")
      .trim()
      .toLowerCase();
    if (teks.includes("keluar") || teks === "kredit" || teks === "out") {
      return "Pengeluaran";
    }
    if (teks.includes("masuk") || teks === "debit" || teks === "in") {
      return "Pemasukan";
    }
    return "";
  }

  function isPengeluaran(row) {
    return normalisasiJenis(row?.jenis) === "Pengeluaran";
  }

  function hitungRingkasanPos(rows) {
    let masuk = 0;
    let keluar = 0;
    let jumlahMasuk = 0;
    let jumlahKeluar = 0;

    rows.forEach((row) => {
      const nominal = parseNominal(row.nominal);
      if (isPengeluaran(row)) {
        keluar += nominal;
        jumlahKeluar += 1;
      } else {
        masuk += nominal;
        jumlahMasuk += 1;
      }
    });

    return {
      masuk,
      keluar,
      saldo: masuk - keluar,
      jumlah: rows.length,
      jumlahMasuk,
      jumlahKeluar,
    };
  }

  function ambilTahunRow(row) {
    const dariKolom = Number(row?.tahun);
    if (Number.isFinite(dariKolom) && dariKolom > 0) return dariKolom;
    if (row?.tanggal) {
      const dariTanggal = Number(String(row.tanggal).slice(0, 4));
      if (Number.isFinite(dariTanggal) && dariTanggal > 0) return dariTanggal;
    }
    return 0;
  }

  function buatAnalisisLokal(stat) {
    const baris = [];
    baris.push(
      `• Rasio Belanja Kas Umum: ${stat.rasioBelanjaPersen}% (Pemasukan ${formatRupiah(
        stat.pemasukanKas,
      )} vs Pengeluaran ${formatRupiah(stat.pengeluaranKas)}).`,
    );

    if (stat.pemasukanKas === 0 && stat.pengeluaranKas === 0) {
      baris.push("• Belum ada arus kas umum yang tercatat untuk dianalisis.");
    } else if (stat.rasioBelanjaPersen <= 70) {
      baris.push(
        "• Kondisi kas umum tergolong SEHAT karena pengeluaran masih di bawah 70% dari pemasukan.",
      );
    } else if (stat.rasioBelanjaPersen <= 90) {
      baris.push(
        "• Status WASPADA: pengeluaran sudah menyerap 70%–90% pemasukan kas umum. Prioritaskan belanja rutin yang mendesak.",
      );
    } else {
      baris.push(
        "• Perhatian TINGGI: pengeluaran kas hampir menyamai atau melebihi pemasukan kas umum berjalan.",
      );
    }

    if (stat.masukJanjiIman > 0 || stat.keluarJanjiIman > 0) {
      const detailJanji =
        stat.keluarJanjiIman > 0
          ? `saldo ${formatRupiah(stat.totalJanjiIman)} (Masuk ${formatRupiah(
              stat.masukJanjiIman,
            )} | Keluar ${formatRupiah(stat.keluarJanjiIman)})`
          : `terkumpul ${formatRupiah(stat.totalJanjiIman)} (${
              stat.jumlahSetoranJanji
            } setoran tercatat)`;
      baris.push(`• Persembahan sukarela Janji Iman ${detailJanji}.`);
    }

    baris.push(
      `• Saldo dana khusus terpisah (Persepuluhan ${formatRupiah(
        stat.totalPersepuluhan,
      )} & Pembangunan ${formatRupiah(
        stat.totalPembangunan,
      )}) terjaga sesuai peruntukannya.`,
    );

    return baris.join("\n");
  }

  async function muatRingkasanDashboard(client) {
    if (sedangMemuat) return;
    sedangMemuat = true;

    try {
      const tahunIni = new Date().getFullYear();

      const [resKk, resJemaat, resPers, resPemb, resJanji, resKas] =
        await Promise.all([
          client.from("keluarga").select("id, kode_kk, nama_kepala_keluarga"),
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
            .select(
              "id, jenis, kategori, nominal, tanggal, keterangan, created_at",
            )
            .order("tanggal", { ascending: false }),
        ]);

      // Catat jika ada tabel utama yang gagal dimuat agar tidak diam-diam jadi Rp 0
      const errorUtama = [
        ["jemaat", resJemaat.error],
        ["persepuluhan", resPers.error],
        ["pembangunan", resPemb.error],
        ["janji_iman", resJanji.error],
        ["kas_umum", resKas.error],
      ].filter(([, err]) => Boolean(err));

      if (errorUtama.length > 0) {
        console.error("Gagal memuat sebagian data dashboard:", errorUtama);
        if (statusEl) {
          const namaTabel = errorUtama.map(([nama]) => nama).join(", ");
          statusEl.textContent = `Sebagian data gagal dimuat (${namaTabel}). Periksa koneksi/RLS Supabase.`;
        }
      } else if (statusEl) {
        statusEl.textContent =
          "Login aktif. Data jemaat dan keuangan tersinkron langsung.";
      }

      const keluargaLamaList = resKk.error ? [] : resKk.data || [];
      const keluargaLamaMap = new Map(keluargaLamaList.map((k) => [k.id, k]));
      const jemaatList = resJemaat.data || [];

      // Kelompokkan Kartu Keluarga berdasarkan kode_kk unik di tabel jemaat
      const kkByKodeMap = new Map();
      const jemaatByIdMap = new Map();

      jemaatList.forEach((j) => {
        jemaatByIdMap.set(j.id, j);

        const kode = String(j.kode_kk || "").trim();
        if (!kode) return;

        const namaOrang = String(j.nama_lengkap || j.nama || "").trim();
        const status = String(j.status_keluarga || "")
          .trim()
          .toLowerCase();
        const isKepala = status.includes("kepala");

        if (!kkByKodeMap.has(kode)) {
          kkByKodeMap.set(kode, {
            kode_kk: kode,
            nama_kepala_keluarga: isKepala
              ? namaOrang
              : String(
                  j.nama_kepala_keluarga || namaOrang || "Tanpa Nama",
                ).trim(),
            sektor: j.sektor || "",
            isKepalaFound: isKepala,
          });
        } else if (isKepala) {
          const existing = kkByKodeMap.get(kode);
          existing.nama_kepala_keluarga =
            namaOrang || existing.nama_kepala_keluarga;
          existing.isKepalaFound = true;
          if (j.sektor) existing.sektor = j.sektor;
        }
      });

      const totalKk = kkByKodeMap.size;

      function resolveLabelKk(row) {
        // 1. Cek langsung dari kode_kk di baris transaksi
        const kodeLangsung = String(row.kode_kk || "").trim();
        if (kodeLangsung) {
          const kk = kkByKodeMap.get(kodeLangsung);
          return {
            label: kk
              ? `${kk.kode_kk} — Kel. ${kk.nama_kepala_keluarga}`
              : kodeLangsung,
            isKk: true,
          };
        }

        // 2. Cek dari jemaat_id (jika transaksi terhubung ke id jemaat)
        if (row.jemaat_id && jemaatByIdMap.has(row.jemaat_id)) {
          const j = jemaatByIdMap.get(row.jemaat_id);
          const kode = String(j.kode_kk || "").trim();
          if (kode && kkByKodeMap.has(kode)) {
            const kk = kkByKodeMap.get(kode);
            return {
              label: `${kk.kode_kk} — Kel. ${kk.nama_kepala_keluarga}`,
              isKk: true,
            };
          }
          return {
            label: j.nama_lengkap || j.nama || "Jemaat",
            isKk: false,
          };
        }

        // 3. Fallback ke keluarga_id (tabel keluarga lama atau id jemaat)
        if (row.keluarga_id) {
          const kkLama = keluargaLamaMap.get(row.keluarga_id);
          if (kkLama) {
            return {
              label: `${kkLama.kode_kk} — Kel. ${kkLama.nama_kepala_keluarga}`,
              isKk: true,
            };
          }
          const jFallback = jemaatByIdMap.get(row.keluarga_id);
          if (jFallback) {
            const kode = String(jFallback.kode_kk || "").trim();
            const kk = kode ? kkByKodeMap.get(kode) : null;
            return {
              label: kk
                ? `${kk.kode_kk} — Kel. ${kk.nama_kepala_keluarga}`
                : jFallback.nama_lengkap || jFallback.nama || "Tanpa KK",
              isKk: Boolean(kk),
            };
          }
        }

        // 4. Fallback nama pemberi teks bebas (jika ada)
        const namaBebas = String(
          row.nama_jemaat || row.nama_pemberi || row.nama_kk || "",
        ).trim();
        if (namaBebas) {
          return { label: namaBebas, isKk: false };
        }

        return { label: "Tanpa KK", isKk: false };
      }

      const dataPers = resPers.data || [];
      const dataPemb = resPemb.data || [];
      const dataJanji = resJanji.data || [];
      const dataKas = resKas.data || [];

      const ringkasanPers = hitungRingkasanPos(dataPers);
      const ringkasanPemb = hitungRingkasanPos(dataPemb);
      const ringkasanJanji = hitungRingkasanPos(dataJanji);

      const pemasukanKas = dataKas
        .filter((r) => normalisasiJenis(r.jenis) === "Pemasukan")
        .reduce((s, r) => s + parseNominal(r.nominal), 0);
      const pengeluaranKas = dataKas
        .filter((r) => normalisasiJenis(r.jenis) === "Pengeluaran")
        .reduce((s, r) => s + parseNominal(r.nominal), 0);
      const saldoKas = pemasukanKas - pengeluaranKas;

      const totalPersepuluhan = ringkasanPers.saldo;
      const totalPembangunan = ringkasanPemb.saldo;
      const totalJanjiIman = ringkasanJanji.saldo;

      const totalDanaKeseluruhan =
        totalPersepuluhan + totalPembangunan + totalJanjiIman + saldoKas;

      // Hitung rasio pengeluaran terhadap pemasukan kas umum
      const rasioBelanjaPersen =
        pemasukanKas > 0
          ? Math.round((pengeluaranKas / pemasukanKas) * 100)
          : pengeluaranKas > 0
            ? 100
            : 0;

      const setoranJanjiOnly = dataJanji.filter((j) => !isPengeluaran(j));
      const setorJanjiTahunIni = setoranJanjiOnly
        .filter((j) => ambilTahunRow(j) === tahunIni)
        .reduce((s, j) => s + parseNominal(j.nominal), 0);

      ringkasanKeuanganTerakhir = {
        tahunIni,
        totalJemaat: jemaatList.length,
        totalKk,
        totalPersepuluhan,
        masukPersepuluhan: ringkasanPers.masuk,
        keluarPersepuluhan: ringkasanPers.keluar,
        totalPembangunan,
        masukPembangunan: ringkasanPemb.masuk,
        keluarPembangunan: ringkasanPemb.keluar,
        totalJanjiIman,
        masukJanjiIman: ringkasanJanji.masuk,
        keluarJanjiIman: ringkasanJanji.keluar,
        setorJanjiTahunIni,
        jumlahSetoranJanji: ringkasanJanji.jumlahMasuk,
        pemasukanKas,
        pengeluaranKas,
        saldoKas,
        totalDanaKeseluruhan,
        rasioBelanjaPersen,
      };

      // Isi Kartu Ringkasan Utama
      const cardTotalJemaat = document.getElementById("cardTotalJemaat");
      const cardTotalKk = document.getElementById("cardTotalKk");
      const cardTotalDana = document.getElementById("cardTotalDana");
      const cardSaldoKas = document.getElementById("cardSaldoKas");
      const cardRasioPersen = document.getElementById("cardRasioPersen");

      if (cardTotalJemaat)
        cardTotalJemaat.textContent = String(jemaatList.length);
      if (cardTotalKk) cardTotalKk.textContent = `${totalKk} Kartu Keluarga`;
      if (cardTotalDana)
        cardTotalDana.textContent = formatRupiah(totalDanaKeseluruhan);
      if (cardSaldoKas) cardSaldoKas.textContent = formatRupiah(saldoKas);
      if (cardRasioPersen)
        cardRasioPersen.textContent = `${rasioBelanjaPersen}%`;

      // Isi Visual Bar Rasio Kas
      const ratioBarFill = document.getElementById("ratioBarFill");
      const badgeKesehatanKas = document.getElementById("badgeKesehatanKas");
      const cardRasioKet = document.getElementById("cardRasioKet");

      const textPemasukanKas = document.getElementById("textPemasukanKas");
      const textPengeluaranKas = document.getElementById("textPengeluaranKas");
      const textSisaKasInfo = document.getElementById("textSisaKasInfo");

      if (textPemasukanKas)
        textPemasukanKas.textContent = formatRupiah(pemasukanKas);
      if (textPengeluaranKas)
        textPengeluaranKas.textContent = formatRupiah(pengeluaranKas);

      if (ratioBarFill) {
        ratioBarFill.style.width = `${Math.min(100, rasioBelanjaPersen)}%`;
        if (rasioBelanjaPersen <= 70) {
          ratioBarFill.style.backgroundColor = "#16a34a";
        } else if (rasioBelanjaPersen <= 90) {
          ratioBarFill.style.backgroundColor = "#d97706";
        } else {
          ratioBarFill.style.backgroundColor = "#dc2626";
        }
      }

      if (pemasukanKas === 0 && pengeluaranKas === 0) {
        if (badgeKesehatanKas) {
          badgeKesehatanKas.className = "badge-status";
          badgeKesehatanKas.textContent = "Belum Ada Transaksi";
        }
        if (cardRasioKet) cardRasioKet.textContent = "Belum ada transaksi kas";
        if (textSisaKasInfo) {
          textSisaKasInfo.textContent =
            "Input kolekte dan pengeluaran operasional di menu Keuangan untuk melihat rasio.";
        }
      } else if (rasioBelanjaPersen <= 70) {
        if (badgeKesehatanKas) {
          badgeKesehatanKas.className = "badge-status";
          badgeKesehatanKas.textContent = "Kas Sehat";
        }
        if (cardRasioKet)
          cardRasioKet.textContent = "Belanja terkendali (< 70%)";
        if (textSisaKasInfo) {
          textSisaKasInfo.textContent = `Sisa kas operasional saat ini ${formatRupiah(
            saldoKas,
          )} (${Math.max(0, 100 - rasioBelanjaPersen)}% dari pemasukan kas masih tersedia).`;
        }
      } else if (rasioBelanjaPersen <= 90) {
        if (badgeKesehatanKas) {
          badgeKesehatanKas.className = "badge-status waspada";
          badgeKesehatanKas.textContent = "Waspada";
        }
        if (cardRasioKet) cardRasioKet.textContent = "Belanja mendekati batas";
        if (textSisaKasInfo) {
          textSisaKasInfo.textContent = `Pengeluaran sudah memakai ${rasioBelanjaPersen}% pemasukan kas umum. Sisa dana operasional ${formatRupiah(
            saldoKas,
          )}.`;
        }
      } else {
        if (badgeKesehatanKas) {
          badgeKesehatanKas.className = "badge-status tinggi";
          badgeKesehatanKas.textContent = "Pengeluaran Tinggi";
        }
        if (cardRasioKet) cardRasioKet.textContent = "Belanja > 90% pemasukan";
        if (textSisaKasInfo) {
          textSisaKasInfo.textContent = `Pengeluaran sudah mencapai ${rasioBelanjaPersen}% dari pemasukan kas umum. Perlu evaluasi pos kebutuhan gereja.`;
        }
      }

      // Isi Rincian 4 Pos Dana
      const posPersepuluhan = document.getElementById("posPersepuluhan");
      const subPersepuluhan = document.getElementById("subPersepuluhan");
      const posPembangunan = document.getElementById("posPembangunan");
      const subPembangunan = document.getElementById("subPembangunan");
      const posJanjiIman = document.getElementById("posJanjiIman");
      const subJanjiIman = document.getElementById("subJanjiIman");
      const posKasUmum = document.getElementById("posKasUmum");
      const subKasUmum = document.getElementById("subKasUmum");

      if (posPersepuluhan)
        posPersepuluhan.textContent = formatRupiah(totalPersepuluhan);
      if (subPersepuluhan) {
        subPersepuluhan.textContent =
          ringkasanPers.keluar > 0
            ? `Masuk ${formatRupiah(ringkasanPers.masuk)} | Keluar ${formatRupiah(ringkasanPers.keluar)}`
            : `${ringkasanPers.jumlahMasuk} setoran tercatat`;
      }

      if (posPembangunan)
        posPembangunan.textContent = formatRupiah(totalPembangunan);
      if (subPembangunan) {
        subPembangunan.textContent =
          ringkasanPemb.keluar > 0
            ? `Masuk ${formatRupiah(ringkasanPemb.masuk)} | Keluar ${formatRupiah(ringkasanPemb.keluar)}`
            : `${ringkasanPemb.jumlahMasuk} setoran tercatat`;
      }

      if (posJanjiIman) posJanjiIman.textContent = formatRupiah(totalJanjiIman);
      if (subJanjiIman) {
        subJanjiIman.textContent =
          ringkasanJanji.keluar > 0
            ? `Masuk ${formatRupiah(ringkasanJanji.masuk)} | Keluar ${formatRupiah(ringkasanJanji.keluar)}`
            : `${ringkasanJanji.jumlahMasuk} setoran sukarela tercatat`;
      }

      if (posKasUmum) posKasUmum.textContent = formatRupiah(saldoKas);
      if (subKasUmum) {
        subKasUmum.textContent = `Masuk ${formatRupiah(
          pemasukanKas,
        )} | Keluar ${formatRupiah(pengeluaranKas)}`;
      }

      // Gabungkan Aktivitas Terbaru dari 4 Pos
      const gabungan = [];

      dataPers.forEach((r) => {
        const info = resolveLabelKk(r);
        const keluar = isPengeluaran(r);
        const tanpaKkKeluar = keluar && !info.isKk && info.label === "Tanpa KK";
        gabungan.push({
          tanggal: r.tanggal || "",
          createdAt: r.created_at || "",
          pos: keluar ? "Persepuluhan (Keluar)" : "Persepuluhan",
          label: tanpaKkKeluar
            ? r.kategori || "Pengeluaran Persepuluhan"
            : info.label,
          isKk: tanpaKkKeluar ? false : info.isKk,
          keterangan:
            r.keterangan ||
            (r.bulan && r.tahun
              ? `Bulan ${r.bulan}/${r.tahun}`
              : keluar
                ? "Pengeluaran persepuluhan"
                : "Persepuluhan"),
          nominal: parseNominal(r.nominal),
          isKeluar: keluar,
        });
      });

      dataPemb.forEach((r) => {
        const info = resolveLabelKk(r);
        const keluar = isPengeluaran(r);
        const tanpaKkKeluar = keluar && !info.isKk && info.label === "Tanpa KK";
        gabungan.push({
          tanggal: r.tanggal || "",
          createdAt: r.created_at || "",
          pos: keluar ? "Pembangunan (Keluar)" : "Pembangunan",
          label: tanpaKkKeluar
            ? r.kategori || "Pengeluaran Pembangunan"
            : info.label,
          isKk: tanpaKkKeluar ? false : info.isKk,
          keterangan:
            r.keterangan ||
            (keluar ? "Pengeluaran pembangunan" : "Dana pembangunan"),
          nominal: parseNominal(r.nominal),
          isKeluar: keluar,
        });
      });

      dataJanji.forEach((r) => {
        const info = resolveLabelKk(r);
        const keluar = isPengeluaran(r);
        const tanpaKkKeluar = keluar && !info.isKk && info.label === "Tanpa KK";
        gabungan.push({
          tanggal: r.tanggal || "",
          createdAt: r.created_at || "",
          pos: keluar ? "Janji Iman (Keluar)" : "Janji Iman",
          label: tanpaKkKeluar
            ? r.kategori || "Pengeluaran Janji Iman"
            : info.label,
          isKk: tanpaKkKeluar ? false : info.isKk,
          keterangan:
            r.keterangan ||
            (keluar
              ? "Pengeluaran Janji Iman"
              : `Janji Iman ${ambilTahunRow(r) || tahunIni}`),
          nominal: parseNominal(r.nominal),
          isKeluar: keluar,
        });
      });

      dataKas.forEach((r) => {
        const jenisBersih = normalisasiJenis(r.jenis) || r.jenis || "Kas";
        gabungan.push({
          tanggal: r.tanggal || "",
          createdAt: r.created_at || "",
          pos: `Kas (${jenisBersih})`,
          label: r.kategori || "-",
          isKk: false,
          keterangan: r.keterangan || "-",
          nominal: parseNominal(r.nominal),
          isKeluar: jenisBersih === "Pengeluaran",
        });
      });

      gabungan.sort((a, b) => {
        const cmpTgl = String(b.tanggal).localeCompare(String(a.tanggal));
        if (cmpTgl !== 0) return cmpTgl;
        return String(b.createdAt).localeCompare(String(a.createdAt));
      });
      const terbaru = gabungan.slice(0, 8);

      const tbody = document.getElementById("tbodyAktivitasTerbaru");
      if (tbody) {
        if (terbaru.length === 0) {
          tbody.innerHTML =
            '<tr><td colspan="5">Belum ada transaksi keuangan. Mulai catat melalui menu Keuangan.</td></tr>';
        } else {
          tbody.innerHTML = terbaru
            .map(
              (item) => `
            <tr>
              <td>${escapeHtml(item.tanggal)}</td>
              <td><strong>${escapeHtml(item.pos)}</strong></td>
              <td>${
                item.isKk
                  ? `<span class="badge-kk">${escapeHtml(item.label)}</span>`
                  : escapeHtml(item.label)
              }</td>
              <td>${escapeHtml(item.keterangan)}</td>
              <td style="color: ${item.isKeluar ? "#b91c1c" : "#15803d"}; font-weight: 700;">
                ${item.isKeluar ? "-" : "+"}${formatRupiah(item.nominal)}
              </td>
            </tr>
          `,
            )
            .join("");
        }
      }
    } finally {
      sedangMemuat = false;
    }
  }

  async function init() {
    const client = getClient();
    if (!client) {
      if (statusEl) statusEl.textContent = "Klien Supabase belum siap.";
      return;
    }

    const { data, error } = await client.auth.getSession();
    if (error || !data?.session) {
      window.location.href = "index.html";
      return;
    }

    if (userEmailEl) {
      userEmailEl.textContent = data.session.user.email || "Pengurus Aktif";
    }

    if (logoutBtn) {
      logoutBtn.addEventListener("click", async function () {
        logoutBtn.disabled = true;
        await client.auth.signOut();
        window.location.href = "index.html";
      });
    }

    const btnAnalisisAi = document.getElementById("btnAnalisisAi");
    const hasilAnalisisAi = document.getElementById("hasilAnalisisAi");
    if (btnAnalisisAi && hasilAnalisisAi) {
      btnAnalisisAi.addEventListener("click", async function () {
        if (!ringkasanKeuanganTerakhir) return;

        if (!N8N_ANALISIS_WEBHOOK_URL) {
          hasilAnalisisAi.textContent =
            buatAnalisisLokal(ringkasanKeuanganTerakhir) +
            "\n\n(Info: Tempel Production URL Webhook n8n ke variabel N8N_ANALISIS_WEBHOOK_URL di js/dashboard.js untuk mengaktifkan saran AI OpenRouter.)";
          return;
        }

        btnAnalisisAi.disabled = true;
        hasilAnalisisAi.textContent =
          "Mengirim angka rasio ke AI OpenRouter via n8n...";

        try {
          const resp = await fetch(N8N_ANALISIS_WEBHOOK_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(ringkasanKeuanganTerakhir),
          });
          const result = await resp.json();
          hasilAnalisisAi.textContent =
            result.analisis ||
            result.output ||
            result.text ||
            result.message ||
            buatAnalisisLokal(ringkasanKeuanganTerakhir);
        } catch (err) {
          hasilAnalisisAi.textContent =
            "Gagal terhubung ke webhook n8n. Berikut ringkasan otomatis:\n\n" +
            buatAnalisisLokal(ringkasanKeuanganTerakhir);
        } finally {
          btnAnalisisAi.disabled = false;
        }
      });
    }

    await muatRingkasanDashboard(client);

    // Muat ulang saldo otomatis saat pengguna kembali dari halaman Keuangan (atasi bfcache/tab switch)
    window.addEventListener("pageshow", function (event) {
      if (event.persisted) {
        muatRingkasanDashboard(client);
      }
    });

    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible") {
        muatRingkasanDashboard(client);
      }
    });
  }

  init();
})();
