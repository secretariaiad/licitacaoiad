/**
 * catmat-sugestor.js - Sugestão de Código CATMAT pela Descrição do Item
 * Sistema de Demandas de Licitação (DFD) — Instituto de Artes e Design / UFJF
 *
 * Módulo independente e separado do processo de Pesquisa de Preços.
 * Utiliza ranking TF-IDF + peso no núcleo da descrição sobre o catálogo oficial (window.CATALOGO_ITENS).
 */

const catmatSugestorService = {
  _indice: null,
  _df: null,
  _totalDocs: 0,
  _timerBusca: null,

  _estado: {
    modo: "demanda", // "demanda" | "geral" | "cesta" | "custom"
    fila: [],        // [{ demandaId, demandaObj, itemIdx, item, label }]
    filaPos: 0,
    sugestoesAtuais: [],
    termoAtual: "",
    substituirDescricao: false,
    salvando: false
  },

  _STOPWORDS: new Set([
    "de", "da", "do", "das", "dos", "para", "com", "sem", "em", "na", "no", "nas", "nos",
    "por", "um", "uma", "uns", "umas", "ao", "aos", "ou", "e", "o", "a", "os", "as", "que",
    "tipo", "uso", "cor", "modelo", "marca", "ref", "referencia", "item", "material",
    "un", "und", "unidade", "medida", "minimo", "maximo", "aproximadamente", "conforme",
    "especificacao", "especificacoes", "caracteristicas", "adicionais", "fornecido",
    "embalagem", "alimentacao", "bivolt", "volts", "ambiente", "sistema", "conjunto", "kit"
  ]),

  _escapeHtml(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  },

  _normalizar(txt) {
    if (!txt) return "";
    return String(txt)
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
  },

  _stem(w) {
    if (!w || w.length <= 3) return w;
    if (w.length > 4) {
      return w.replace(/(oes|aes|ais|eis|is|es|s)$/, "");
    }
    return w.replace(/s$/, "");
  },

  _tokenizar(txt) {
    const norm = this._normalizar(txt).replace(/[^a-z0-9]+/g, " ");
    const partes = norm.split(/\s+/).filter(Boolean);
    const out = [];
    for (let i = 0; i < partes.length; i++) {
      const w = partes[i];
      if (w.length < 2 || this._STOPWORDS.has(w)) continue;
      const stemmed = this._stem(w);
      if (stemmed.length >= 2 && !this._STOPWORDS.has(stemmed)) {
        out.push(stemmed);
      }
    }
    return out;
  },

  _isCodigoNumerico(cod) {
    return /^\d{3,10}$/.test(String(cod || "").trim());
  },

  itemSemCatmat(it) {
    if (!it || typeof it !== "object") return false;
    const cod = String(it.codigo || "").trim();
    if (Boolean(it.fora_catalogo || it.id_item === "CUSTOM")) return true;
    if (!cod || cod === "-" || cod.toUpperCase().includes("CATMAT")) return true;
    return !this._isCodigoNumerico(cod);
  },

  _garantirIndice() {
    if (this._indice && this._df) return true;
    const raw = (typeof window !== "undefined" && Array.isArray(window.CATALOGO_ITENS))
      ? window.CATALOGO_ITENS
      : [];
    if (raw.length === 0) return false;

    const df = new Map();
    const indice = [];

    for (let i = 0; i < raw.length; i++) {
      const r = raw[i];
      if (!Array.isArray(r)) continue;
      const codigo = String(r[5] || "").trim();
      if (!this._isCodigoNumerico(codigo)) continue;

      const descricao = String(r[6] || "");
      const subelementoDesc = String(r[4] || "");
      const head = descricao.split(/[,.;:]/)[0];
      const headToks = new Set(this._tokenizar(head));
      const fullToks = new Set(this._tokenizar(`${descricao} ${subelementoDesc}`));

      fullToks.forEach(t => {
        df.set(t, (df.get(t) || 0) + 1);
      });

      indice.push({
        id_item: String(r[0] || ""),
        elemento: String(r[1] || ""),
        desc_elemento: String(r[2] || ""),
        subelemento: String(r[3] || ""),
        desc_subelemento: subelementoDesc,
        codigo,
        descricao,
        unidade: String(r[7] || "UN"),
        headToks,
        fullToks,
        fullArr: Array.from(fullToks)
      });
    }

    this._indice = indice;
    this._df = df;
    this._totalDocs = indice.length;
    return indice.length > 0;
  },

  sugerirCatmatPorDescricao(descricao, especificacoes = "", categoriaPreferida = "", limite = 10) {
    if (!this._garantirIndice()) return [];

    const descToks = this._tokenizar(descricao);
    const especToks = this._tokenizar(especificacoes);
    const vistosQuery = new Set();
    const qToks = [];
    for (const t of [...descToks, ...especToks]) {
      if (!vistosQuery.has(t)) {
        vistosQuery.add(t);
        qToks.push(t);
      }
    }
    if (qToks.length === 0) return [];

    const coreSet = new Set(descToks.slice(0, 4));
    const N = this._totalDocs;
    const catPref = this._normalizar(categoriaPreferida);
    const prefPermanente = catPref.includes("permanente");
    const prefConsumo = catPref.includes("consumo");

    let maxTeorico = 0;
    const tokenIdfs = qToks.map(t => {
      const idf = Math.log((N + 1) / ((this._df.get(t) || 0) + 1));
      maxTeorico += idf * (coreSet.has(t) ? 3.5 : 2.2);
      return { token: t, idf, isCore: coreSet.has(t) };
    });
    if (maxTeorico <= 0) maxTeorico = 1;

    const candidatos = [];
    for (let i = 0; i < this._indice.length; i++) {
      const item = this._indice[i];
      let score = 0;
      const termosCoincidentes = [];

      for (let j = 0; j < tokenIdfs.length; j++) {
        const { token, idf, isCore } = tokenIdfs[j];
        if (item.headToks.has(token)) {
          score += idf * (isCore ? 3.5 : 2.2);
          termosCoincidentes.push(token);
        } else if (item.fullToks.has(token)) {
          score += idf * (isCore ? 1.4 : 0.8);
          termosCoincidentes.push(token);
        } else if (token.length >= 4) {
          const prefMatch = item.fullArr.some(dt => dt.length >= 4 && (dt.startsWith(token) || token.startsWith(dt)));
          if (prefMatch) {
            score += idf * 0.6;
            termosCoincidentes.push(`~${token}`);
          }
        }
      }

      if (score <= 0) continue;

      if (prefPermanente && item.elemento === "449052") {
        score *= 1.1;
      } else if (prefConsumo && item.elemento === "339030") {
        score *= 1.1;
      }

      const aderenciaRaw = Math.round((score / maxTeorico) * 100);
      const aderenciaPercent = Math.max(15, Math.min(99, aderenciaRaw));

      candidatos.push({
        id_item: item.id_item,
        codigo: item.codigo,
        descricao: item.descricao,
        unidade: item.unidade,
        elemento: item.elemento,
        desc_elemento: item.desc_elemento,
        subelemento: item.subelemento,
        desc_subelemento: item.desc_subelemento,
        score: Number(score.toFixed(2)),
        aderenciaPercent,
        termosCoincidentes
      });
    }

    candidatos.sort((a, b) => b.score - a.score);

    const dedup = [];
    const codigosVistos = new Set();
    for (let i = 0; i < candidatos.length; i++) {
      const c = candidatos[i];
      if (codigosVistos.has(c.codigo)) continue;
      codigosVistos.add(c.codigo);
      dedup.push(c);
      if (dedup.length >= limite) break;
    }
    return dedup;
  },

  _obterDemandasCache() {
    try {
      const arr = JSON.parse(localStorage.getItem("solicitacoes_iad") || "[]");
      return Array.isArray(arr) ? arr : [];
    } catch (e) {
      return [];
    }
  },

  async _carregarDemandasAtualizadas() {
    const svc = (typeof window !== "undefined" && window.demandasSupabase) ||
      (typeof demandasSupabase !== "undefined" ? demandasSupabase : null);
    if (svc && typeof svc.listarDemandas === "function") {
      try {
        const dados = await svc.listarDemandas();
        if (Array.isArray(dados)) {
          const normFn = typeof normalizarDemandaSupabase === "function" ? normalizarDemandaSupabase : (x => x);
          const norm = dados.map(normFn);
          try {
            localStorage.setItem("solicitacoes_iad", JSON.stringify(norm));
          } catch (e) {}
          return norm;
        }
      } catch (e) {}
    }
    return this._obterDemandasCache();
  },

  _isExcluida(d) {
    const st = String((d && d.status) || "").toLowerCase().trim();
    return st === "excluída" || st === "excluida";
  },

  async abrirParaItemDemanda(demandaId, itemIdx) {
    const demandas = await this._carregarDemandasAtualizadas();
    const demanda = demandas.find(d => String(d.id) === String(demandaId));
    if (!demanda || !Array.isArray(demanda.itens) || !demanda.itens[itemIdx]) {
      if (typeof mostrarToast === "function") {
        mostrarToast("Item não encontrado para sugestão de CATMAT.", "error");
      }
      return;
    }

    const fila = [];
    demanda.itens.forEach((it, idx) => {
      if (idx === Number(itemIdx) || this.itemSemCatmat(it)) {
        fila.push({
          demandaId: demanda.id,
          demandaObj: demanda,
          itemIdx: idx,
          item: it,
          label: `Demanda #${demanda.id} — Item #${idx + 1}`
        });
      }
    });

    const pos = Math.max(0, fila.findIndex(f => f.itemIdx === Number(itemIdx)));
    this._abrirComFila("demanda", fila, pos);
  },

  async abrirParaDemanda(demandaId) {
    const demandas = await this._carregarDemandasAtualizadas();
    const demanda = demandas.find(d => String(d.id) === String(demandaId));
    if (!demanda || !Array.isArray(demanda.itens)) return;

    const fila = [];
    demanda.itens.forEach((it, idx) => {
      if (this.itemSemCatmat(it)) {
        fila.push({
          demandaId: demanda.id,
          demandaObj: demanda,
          itemIdx: idx,
          item: it,
          label: `Demanda #${demanda.id} — Item #${idx + 1}`
        });
      }
    });

    if (fila.length === 0) {
      if (typeof mostrarToast === "function") {
        mostrarToast("Todos os itens desta demanda já possuem código CATMAT.", "info");
      }
      return;
    }
    this._abrirComFila("demanda", fila, 0);
  },

  async abrirVisaoGeralSemCatmat() {
    const demandas = await this._carregarDemandasAtualizadas();
    const ativas = demandas.filter(d => !this._isExcluida(d));
    const fila = [];

    ativas.forEach(d => {
      (Array.isArray(d.itens) ? d.itens : []).forEach((it, idx) => {
        if (this.itemSemCatmat(it)) {
          fila.push({
            demandaId: d.id,
            demandaObj: d,
            itemIdx: idx,
            item: it,
            label: `Demanda #${d.id} (${d.setor_solicitante || "IAD"}) — Item #${idx + 1}`
          });
        }
      });
    });

    if (fila.length === 0) {
      if (typeof mostrarToast === "function") {
        mostrarToast("Nenhum item pendente sem CATMAT nas demandas ativas!", "success");
      }
      return;
    }
    this._abrirComFila("geral", fila, 0);
  },

  abrirParaItemCesta(cestaIdx) {
    const cesta = typeof itensDaDemanda !== "undefined" ? itensDaDemanda : (window.itensDaDemanda || []);
    const it = cesta[cestaIdx];
    if (!it) {
      if (typeof mostrarToast === "function") mostrarToast("Item da cesta não encontrado.", "error");
      return;
    }
    this._abrirComFila("cesta", [{
      demandaId: null,
      demandaObj: null,
      itemIdx: Number(cestaIdx),
      item: it,
      label: `Cesta da Solicitação — Item #${Number(cestaIdx) + 1}`
    }], 0);
  },

  abrirParaFormularioCustom() {
    const desc = (document.getElementById("customDescricao")?.value || "").trim();
    if (!desc) {
      if (typeof mostrarToast === "function") {
        mostrarToast("Digite primeiro a descrição do material para sugerir o CATMAT.", "warning");
      }
      document.getElementById("customDescricao")?.focus();
      return;
    }
    const itemTemp = {
      descricao: desc,
      especificacoes: (document.getElementById("customJustificativa")?.value || "").trim(),
      categoria_item: document.getElementById("customCategoria")?.value || "Consumo",
      unidade: document.getElementById("customUnidade")?.value || "UN",
      codigo: (document.getElementById("customCodigo")?.value || "").trim() || "NÃO CONSTA NO CATMAT"
    };
    this._abrirComFila("custom", [{
      demandaId: null,
      demandaObj: null,
      itemIdx: 0,
      item: itemTemp,
      label: "Novo Item Fora do Catálogo"
    }], 0);
  },

  _abrirComFila(modo, fila, pos = 0) {
    this._estado.modo = modo;
    this._estado.fila = fila;
    this._estado.filaPos = Math.max(0, Math.min(pos, fila.length - 1));
    this._estado.salvando = false;

    const modal = document.getElementById("modalSugerirCatmat");
    if (!modal) return;

    this._atualizarSugestoesDoItemAtual();
    this.renderizarModal();

    modal.classList.add("open", "show");
    modal.style.display = "flex";
    if (window.lucide && typeof window.lucide.createIcons === "function") {
      window.lucide.createIcons();
    }
  },

  fecharModal() {
    const modal = document.getElementById("modalSugerirCatmat");
    if (modal) {
      modal.classList.remove("open", "show");
      modal.style.display = "";
    }
  },

  _itemAtualFila() {
    return this._estado.fila[this._estado.filaPos] || null;
  },

  _atualizarSugestoesDoItemAtual(termoCustom = null) {
    const entry = this._itemAtualFila();
    if (!entry) {
      this._estado.sugestoesAtuais = [];
      this._estado.termoAtual = "";
      return;
    }
    const it = entry.item;
    const termo = termoCustom !== null ? termoCustom : String(it.descricao || "");
    this._estado.termoAtual = termo;
    const specs = termoCustom !== null ? "" : String(it.especificacoes || it.observacoes || "");
    const cat = String(it.categoria_item || (entry.demandaObj && entry.demandaObj.categoria) || "");
    this._estado.sugestoesAtuais = this.sugerirCatmatPorDescricao(termo, specs, cat, 10);
  },

  selecionarItemFila(pos) {
    const idx = Number(pos);
    if (isNaN(idx) || idx < 0 || idx >= this._estado.fila.length) return;
    this._estado.filaPos = idx;
    this._atualizarSugestoesDoItemAtual(null);
    this.renderizarModal();
  },

  onDigitarTermoRefinamento(valor) {
    clearTimeout(this._timerBusca);
    this._timerBusca = setTimeout(() => {
      this._atualizarSugestoesDoItemAtual(valor);
      this._renderizarListaSugestoes();
    }, 180);
  },

  onAlterarSubstituirDescricao(checked) {
    this._estado.substituirDescricao = Boolean(checked);
  },

  _renderizarListaSugestoes() {
    const listaEl = document.getElementById("catmatSugListaResultados");
    if (!listaEl) return;
    const sugs = this._estado.sugestoesAtuais || [];

    if (sugs.length === 0) {
      listaEl.innerHTML = `
        <div style="text-align: center; padding: 1.75rem 1rem; color: #64748b; font-size: 0.85rem;">
          Nenhuma correspondência encontrada no catálogo local da UFJF para este termo.<br>
          Tente simplificar as palavras-chave acima (ex.: apenas o nome principal do objeto) ou consulte o Catálogo Oficial Compras.gov.br abaixo.
        </div>
      `;
      return;
    }

    listaEl.innerHTML = `
      <table class="items-table" style="font-size: 0.8rem; margin: 0;">
        <thead>
          <tr>
            <th style="width: 90px;">CATMAT</th>
            <th style="width: 78px; text-align: center;">Aderência</th>
            <th>Descrição Oficial no Catálogo</th>
            <th style="width: 65px; text-align: center;">Unid.</th>
            <th style="width: 120px; text-align: center;">Ação</th>
          </tr>
        </thead>
        <tbody>
          ${sugs.map((s, idx) => {
            const corBadge = s.aderenciaPercent >= 65
              ? "background: #dcfce7; color: #166534; border: 1px solid #bbf7d0;"
              : (s.aderenciaPercent >= 40
                ? "background: #dbeafe; color: #1e40af; border: 1px solid #bfdbfe;"
                : "background: #f1f5f9; color: #475569; border: 1px solid #cbd5e1;");
            return `
              <tr>
                <td>
                  <span class="badge badge-primary" style="font-family: monospace; font-size: 0.78rem;">${this._escapeHtml(s.codigo)}</span>
                  ${s.id_item ? `<div style="font-size: 0.68rem; color: #64748b; margin-top: 2px;">ID ${this._escapeHtml(s.id_item)}</div>` : ""}
                </td>
                <td style="text-align: center;">
                  <span class="badge" style="${corBadge} font-weight: 700;">${s.aderenciaPercent}%</span>
                </td>
                <td>
                  <div style="font-weight: 600; color: #0f172a; line-height: 1.35;">${this._escapeHtml(s.descricao)}</div>
                  <div style="font-size: 0.71rem; color: #64748b; margin-top: 3px;">
                    ${this._escapeHtml(s.elemento)} &bull; ${this._escapeHtml(s.desc_subelemento || "-")}
                    ${s.termosCoincidentes.length > 0 ? ` &bull; Termos: <em>${this._escapeHtml(s.termosCoincidentes.slice(0, 5).join(", "))}</em>` : ""}
                  </div>
                </td>
                <td style="text-align: center; font-weight: 600;">${this._escapeHtml(s.unidade || "UN")}</td>
                <td style="text-align: center;">
                  <button type="button" class="btn btn-primary" ${this._estado.salvando ? "disabled" : ""} style="padding: 0.35rem 0.65rem; font-size: 0.75rem;" onclick="catmatSugestorService.aplicarSugestao(${idx})">
                    Aplicar CATMAT
                  </button>
                </td>
              </tr>
            `;
          }).join("")}
        </tbody>
      </table>
    `;
  },

  renderizarModal() {
    const bodyEl = document.getElementById("conteudoModalSugerirCatmat");
    if (!bodyEl) return;

    const entry = this._itemAtualFila();
    if (!entry) {
      bodyEl.innerHTML = `<div style="text-align: center; padding: 2rem; color: #64748b;">Nenhum item selecionado.</div>`;
      return;
    }

    const it = entry.item;
    const fila = this._estado.fila;
    const catItem = it.categoria_item || (entry.demandaObj && entry.demandaObj.categoria) || "Consumo";

    bodyEl.innerHTML = `
      ${fila.length > 1 ? `
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 0.75rem; flex-wrap: wrap; background: #eff6ff; border: 1px solid #bfdbfe; padding: 0.65rem 0.9rem; border-radius: 6px; margin-bottom: 0.9rem;">
          <div style="font-size: 0.82rem; color: #1e3a8a; font-weight: 600;">
            Fila de Itens sem CATMAT (${this._estado.filaPos + 1} de ${fila.length})
          </div>
          <select class="form-control" style="max-width: 460px; padding: 0.35rem 0.55rem; font-size: 0.8rem;" onchange="catmatSugestorService.selecionarItemFila(this.value)">
            ${fila.map((f, idx) => `
              <option value="${idx}" ${idx === this._estado.filaPos ? "selected" : ""}>
                ${this._escapeHtml(f.label)} — ${this._escapeHtml(String(f.item.descricao || "").slice(0, 60))}
              </option>
            `).join("")}
          </select>
        </div>
      ` : ""}

      <div style="background: #fffdf5; border: 1px solid #fde68a; border-left: 4px solid #d97706; border-radius: 6px; padding: 0.75rem 0.95rem; margin-bottom: 0.9rem;">
        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 4px;">
          <strong style="color: #92400e; font-size: 0.84rem;">${this._escapeHtml(entry.label)}</strong>
          <span class="badge badge-warning" style="font-size: 0.72rem;">Código atual: ${this._escapeHtml(it.codigo || "Sem CATMAT")} &bull; ${this._escapeHtml(catItem)} &bull; ${this._escapeHtml(it.unidade || "UN")}</span>
        </div>
        <div style="font-size: 0.88rem; font-weight: 600; color: #0f172a;">${this._escapeHtml(it.descricao || "-")}</div>
        ${(it.especificacoes || it.observacoes) ? `
          <div style="font-size: 0.78rem; color: #475569; margin-top: 4px;">
            <strong>Especificações:</strong> ${this._escapeHtml(it.especificacoes || it.observacoes)}
          </div>
        ` : ""}
      </div>

      <div style="display: grid; grid-template-columns: 1fr auto; gap: 0.6rem; align-items: end; margin-bottom: 0.65rem;">
        <div class="form-group" style="margin-bottom: 0;">
          <label for="catmatSugTermo" style="font-size: 0.8rem;">Termos de busca para sugestão (edite se quiser refinar)</label>
          <input type="text" id="catmatSugTermo" class="form-control" value="${this._escapeHtml(this._estado.termoAtual)}" oninput="catmatSugestorService.onDigitarTermoRefinamento(this.value)" placeholder="Digite palavras-chave do material...">
        </div>
        <button type="button" class="btn btn-outline" onclick="catmatSugestorService.onDigitarTermoRefinamento(document.getElementById('catmatSugTermo')?.value || '')">
          Atualizar Sugestões
        </button>
      </div>

      <label style="display: flex; align-items: center; gap: 0.45rem; font-size: 0.79rem; color: #334155; cursor: pointer; margin-bottom: 0.85rem;">
        <input type="checkbox" id="catmatSugSubstituirDesc" ${this._estado.substituirDescricao ? "checked" : ""} onchange="catmatSugestorService.onAlterarSubstituirDescricao(this.checked)">
        <span>Substituir a descrição do item pela descrição oficial do CATMAT selecionado (preservando o texto original em <em>Especificações</em>)</span>
      </label>

      <div id="catmatSugListaResultados" style="max-height: 310px; overflow-y: auto; border: 1px solid #e2e8f0; border-radius: 6px; margin-bottom: 0.9rem;"></div>

      <div style="display: flex; justify-content: space-between; align-items: end; flex-wrap: wrap; gap: 0.75rem; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 0.75rem;">
        <div style="font-size: 0.78rem; color: #475569; max-width: 390px;">
          Não encontrou no catálogo local da UFJF? Consulte o
          <a href="https://catalogo.compras.gov.br/cnbs-web/busca" target="_blank" rel="noopener noreferrer" style="color: #1e40af; font-weight: 700; text-decoration: underline;">Catálogo Oficial Compras.gov.br</a>
          e informe o código ao lado:
        </div>
        <div style="display: flex; gap: 0.5rem; align-items: end;">
          <div class="form-group" style="margin-bottom: 0;">
            <label for="catmatSugCodigoManual" style="font-size: 0.74rem;">Código CATMAT manual</label>
            <input type="text" id="catmatSugCodigoManual" class="form-control" style="width: 145px; padding: 0.35rem 0.55rem;" placeholder="Ex.: 432816">
          </div>
          <button type="button" class="btn btn-outline" ${this._estado.salvando ? "disabled" : ""} onclick="catmatSugestorService.aplicarCodigoManual()">
            Aplicar Código
          </button>
        </div>
      </div>
    `;

    this._renderizarListaSugestoes();
  },

  async aplicarSugestao(sugIdx) {
    const sug = (this._estado.sugestoesAtuais || [])[sugIdx];
    if (!sug) return;
    await this._aplicarDadosCatmat(sug);
  },

  async aplicarCodigoManual() {
    const cod = (document.getElementById("catmatSugCodigoManual")?.value || "").trim();
    if (!this._isCodigoNumerico(cod)) {
      if (typeof mostrarToast === "function") {
        mostrarToast("Informe um código CATMAT numérico válido (3 a 10 dígitos).", "error");
      }
      return;
    }

    // Tenta localizar no catálogo local para enriquecer elemento/subelemento se existir
    this._garantirIndice();
    const encontrado = (this._indice || []).find(item => item.codigo === cod);
    await this._aplicarDadosCatmat(encontrado || {
      codigo: cod,
      id_item: "",
      descricao: "",
      unidade: "",
      elemento: "",
      desc_elemento: "",
      subelemento: "",
      desc_subelemento: ""
    });
  },

  _mesclarItemComCatmat(itemOrig, dadosCatmat, substituirDesc) {
    const atualizado = { ...itemOrig };
    const descOriginal = String(atualizado.descricao || "").trim();
    const specsOrig = String(atualizado.especificacoes || atualizado.observacoes || "").trim();

    atualizado.codigo = String(dadosCatmat.codigo).trim();
    atualizado.fora_catalogo = false;

    if (dadosCatmat.id_item) atualizado.id_item = dadosCatmat.id_item;
    else if (atualizado.id_item === "CUSTOM") atualizado.id_item = null;

    if (dadosCatmat.elemento) {
      atualizado.elemento = dadosCatmat.elemento;
      atualizado.desc_elemento = dadosCatmat.desc_elemento || atualizado.desc_elemento || "";
      if (dadosCatmat.elemento === "449052") atualizado.categoria_item = "Permanente";
      else if (dadosCatmat.elemento === "339030") atualizado.categoria_item = "Consumo";
    }
    if (dadosCatmat.subelemento) {
      atualizado.subelemento = dadosCatmat.subelemento;
      atualizado.desc_subelemento = dadosCatmat.desc_subelemento || atualizado.desc_subelemento || "";
    }

    if (substituirDesc && dadosCatmat.descricao) {
      atualizado.descricao = dadosCatmat.descricao;
      if (descOriginal && descOriginal !== dadosCatmat.descricao) {
        atualizado.especificacoes = specsOrig
          ? `${specsOrig} | Desc. original: ${descOriginal}`
          : `Desc. original: ${descOriginal}`;
      }
    }

    return atualizado;
  },

  async _aplicarDadosCatmat(dadosCatmat) {
    const entry = this._itemAtualFila();
    if (!entry || this._estado.salvando) return;

    const substituirDesc = Boolean(
      document.getElementById("catmatSugSubstituirDesc")?.checked ?? this._estado.substituirDescricao
    );

    if (this._estado.modo === "custom") {
      if (typeof window.aplicarCatmatNoFormularioCustom === "function") {
        window.aplicarCatmatNoFormularioCustom(dadosCatmat, substituirDesc);
      } else {
        const inpCod = document.getElementById("customCodigo");
        if (inpCod) inpCod.value = dadosCatmat.codigo;
      }
      this.fecharModal();
      if (typeof mostrarToast === "function") {
        mostrarToast(`✓ CATMAT ${dadosCatmat.codigo} aplicado ao formulário!`, "success");
      }
      return;
    }

    if (this._estado.modo === "cesta") {
      const cesta = typeof itensDaDemanda !== "undefined" ? itensDaDemanda : (window.itensDaDemanda || []);
      if (cesta[entry.itemIdx]) {
        cesta[entry.itemIdx] = this._mesclarItemComCatmat(cesta[entry.itemIdx], dadosCatmat, substituirDesc);
        if (typeof renderizarTabelaCesta === "function") renderizarTabelaCesta();
        if (typeof dispararAutoSave === "function") dispararAutoSave();
      }
      this.fecharModal();
      if (typeof mostrarToast === "function") {
        mostrarToast(`✓ CATMAT ${dadosCatmat.codigo} vinculado ao item da cesta!`, "success");
      }
      return;
    }

    // Modo demanda salva / visão geral
    const demanda = entry.demandaObj;
    if (!demanda || !Array.isArray(demanda.itens) || !demanda.itens[entry.itemIdx]) return;

    const novosItens = demanda.itens.map((it, idx) =>
      idx === entry.itemIdx ? this._mesclarItemComCatmat(it, dadosCatmat, substituirDesc) : it
    );

    this._estado.salvando = true;
    this.renderizarModal();

    let salvouNuvem = false;
    const svc = (typeof window !== "undefined" && window.demandasSupabase) ||
      (typeof demandasSupabase !== "undefined" ? demandasSupabase : null);

    if (svc && typeof svc.atualizarItens === "function") {
      try {
        const res = await svc.atualizarItens(demanda.id, novosItens);
        salvouNuvem = Boolean(res && res.sucesso);
      } catch (e) {
        console.warn("Falha ao persistir CATMAT no Supabase:", e);
      }
    }

    demanda.itens = novosItens;
    try {
      const cache = this._obterDemandasCache();
      const idxCache = cache.findIndex(d => String(d.id) === String(demanda.id));
      if (idxCache >= 0) {
        cache[idxCache].itens = novosItens;
        localStorage.setItem("solicitacoes_iad", JSON.stringify(cache));
      }
    } catch (e) {}

    if (typeof solicitacaoVisualizadaAtual !== "undefined" && solicitacaoVisualizadaAtual &&
      String(solicitacaoVisualizadaAtual.id) === String(demanda.id)) {
      if (typeof abrirDetalhesSolicitacao === "function") {
        abrirDetalhesSolicitacao(demanda.id);
      }
    }
    if (typeof carregarHistoricoSolicitacoes === "function") {
      carregarHistoricoSolicitacoes();
    }
    if (typeof renderizarPainelGestao === "function") {
      renderizarPainelGestao(this._obterDemandasCache());
    }

    this._estado.salvando = false;

    if (typeof mostrarToast === "function") {
      mostrarToast(
        salvouNuvem
          ? `✓ CATMAT ${dadosCatmat.codigo} aplicado e salvo na Demanda #${demanda.id}!`
          : `✓ CATMAT ${dadosCatmat.codigo} aplicado localmente (Demanda #${demanda.id}).`,
        salvouNuvem ? "success" : "warning"
      );
    }

    // Remove o item já classificado da fila e avança ou fecha
    this._estado.fila.splice(this._estado.filaPos, 1);
    if (this._estado.fila.length === 0) {
      this.fecharModal();
      return;
    }
    if (this._estado.filaPos >= this._estado.fila.length) {
      this._estado.filaPos = this._estado.fila.length - 1;
    }
    this._atualizarSugestoesDoItemAtual(null);
    this.renderizarModal();
  }
};

if (typeof window !== "undefined") {
  window.catmatSugestorService = catmatSugestorService;
}
