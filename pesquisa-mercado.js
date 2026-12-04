/**
 * pesquisa-mercado.js - Pesquisa de Mercado (Painel de Preços / IN SEGES/ME nº 65/2021)
 * Sistema de Demandas de Licitação (DFD) — Instituto de Artes e Design / UFJF
 * Acesso RESTRITO a Administradores. Não altera dados da demanda do solicitante.
 */

const pesquisaMercadoService = {
  TABELA: "pesquisas_mercado_dfd",
  LOCAL_KEY: "pesquisas_mercado_dfd_local_v1",
  MAX_AMOSTRAS_POR_ITEM: 40,

  MODALIDADES_MAP: {
    "1": "Convite",
    "2": "Tomada de Preços",
    "3": "Concorrência",
    "4": "Concorrência Internacional",
    "5": "Pregão",
    "6": "Dispensa de Licitação",
    "7": "Inexigibilidade",
    "20": "Concurso",
    "22": "Tomada de Preços T&P",
    "33": "Concorrência Internacional"
  },

  UFS: [
    "", "MG", "SP", "RJ", "ES", "DF", "AC", "AL", "AP", "AM", "BA", "CE",
    "GO", "MA", "MT", "MS", "PA", "PB", "PR", "PE", "PI", "RN", "RS", "RO",
    "RR", "SC", "SE", "TO"
  ],

  _estado: {
    demanda: null,
    pesquisaId: null,
    statusPesquisa: "Rascunho",
    snapshotDivergente: false,
    tabelaSupabaseAusente: false,
    proxyDesatualizado: false,
    ultimoErroGeral: "",
    consultando: false,
    itens: [],
    itemExpandidoIdx: null,
    observacoesMetodologia: "",
    parametros: {
      meses: 12,
      dataInicio: "",
      dataFim: "",
      estado: "",
      esfera: "",
      modalidade: "",
      regraOutlier: "nenhum",
      metodoPadrao: "media"
    }
  },

  _isAdmin() {
    if (typeof isUsuarioSessaoAdmin === "function") {
      return isUsuarioSessaoAdmin();
    }
    if (typeof authService !== "undefined" && typeof authService.obterSessao === "function") {
      return authService.isUsuarioAdmin(authService.obterSessao());
    }
    return false;
  },

  _escapeHtml(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  },

  _formatarMoeda(v) {
    return (Number(v) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  },

  _formatarDataBr(isoStr) {
    if (!isoStr) return "-";
    const s = String(isoStr).trim();
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[3]}/${m[2]}/${m[1]}`;
    const d = new Date(s);
    if (!isNaN(d.getTime())) return d.toLocaleDateString("pt-BR");
    return s;
  },

  _subtrairMesesIso(dataBase, meses) {
    const d = new Date(dataBase.getTime());
    d.setMonth(d.getMonth() - Number(meses || 12));
    return d.toISOString().slice(0, 10);
  },

  _datasPadrao(meses = 12) {
    const hoje = new Date();
    return {
      dataFim: hoje.toISOString().slice(0, 10),
      dataInicio: this._subtrairMesesIso(hoje, meses)
    };
  },

  /**
   * Normaliza apenas sinônimos reais de unidade.
   * IMPORTANTE: LT significa LATA (ex.: latas de tinta/óleo 300mL/900mL), NUNCA Litro (L).
   */
  normalizarUnidade(u) {
    const raw = String(u || "")
      .toUpperCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim();
    if (!raw) return "";

    const aliases = {
      "UN": "UN",
      "UND": "UN",
      "UNID": "UN",
      "UNIDADE": "UN",
      "PC": "UN",
      "PCA": "UN",
      "PECA": "UN",
      "CX": "CX",
      "CAIXA": "CX",
      "PCT": "PCT",
      "PACOTE": "PCT",
      "RO": "RO",
      "RL": "RO",
      "ROLO": "RO",
      "FR": "FR",
      "FRASCO": "FR",
      "GL": "GL",
      "GALAO": "GL",
      "PT": "PT",
      "POTE": "PT",
      "M²": "M2",
      "M2": "M2",
      "L": "L",
      "LITRO": "L",
      "LT": "LT",
      "LATA": "LT",
      "JG": "JG",
      "JOGO": "JG",
      "KIT": "KIT",
      "PAR": "PAR",
      "KG": "KG",
      "QUILOGRAMA": "KG",
      "G": "G",
      "GRAMA": "G",
      "ML": "ML",
      "M": "M",
      "METRO": "M",
      "RESMA": "RESMA",
      "BL": "BL",
      "BLOCO": "BL",
      "TB": "TB",
      "TUBO": "TB",
      "BISNAGA": "BISNAGA",
      "FD": "FD",
      "FARDO": "FD",
      "BOB": "BOB",
      "BOBINA": "BOB"
    };
    return aliases[raw] || raw;
  },

  calcularSnapshotHash(demanda) {
    if (!demanda) return "";
    const base = {
      id: demanda.id || null,
      categoria: demanda.categoria || "",
      itens: (Array.isArray(demanda.itens) ? demanda.itens : []).map(it => ({
        codigo: String(it.codigo || "").trim(),
        descricao: String(it.descricao || "").trim(),
        unidade: String(it.unidade || "").trim(),
        quantidade: Number(it.quantidade || 1),
        valor: Number(it.valor_unitario_estimado !== undefined ? it.valor_unitario_estimado : (it.valor_unitario || 0))
      }))
    };
    const str = JSON.stringify(base);
    let hash = 5381;
    for (let i = 0; i < str.length; i++) {
      hash = ((hash << 5) + hash) ^ str.charCodeAt(i);
    }
    return `dfd_${(hash >>> 0).toString(16)}`;
  },

  calcularEstatisticas(valores) {
    const nums = (Array.isArray(valores) ? valores : [])
      .map(v => Number(v))
      .filter(v => !isNaN(v) && isFinite(v) && v > 0)
      .sort((a, b) => a - b);

    const n = nums.length;
    if (n === 0) {
      return { n: 0, media: 0, mediana: 0, menor: 0, maior: 0, desvioPadrao: 0, cvPercent: 0 };
    }

    const soma = nums.reduce((acc, v) => acc + v, 0);
    const media = soma / n;
    const meio = Math.floor(n / 2);
    const mediana = n % 2 === 1 ? nums[meio] : (nums[meio - 1] + nums[meio]) / 2;
    const menor = nums[0];
    const maior = nums[n - 1];

    let desvioPadrao = 0;
    if (n >= 2) {
      const variancia = nums.reduce((acc, v) => acc + Math.pow(v - media, 2), 0) / (n - 1);
      desvioPadrao = Math.sqrt(variancia);
    }
    const cvPercent = media > 0 ? (desvioPadrao / media) * 100 : 0;

    return {
      n,
      media: Number(media.toFixed(2)),
      mediana: Number(mediana.toFixed(2)),
      menor: Number(menor.toFixed(2)),
      maior: Number(maior.toFixed(2)),
      desvioPadrao: Number(desvioPadrao.toFixed(2)),
      cvPercent: Number(cvPercent.toFixed(1))
    };
  },

  _extrairModalidadeIdCompra(idCompra) {
    const s = String(idCompra || "").trim();
    if (s.length >= 8) {
      const mod = s.slice(6, 8);
      return String(parseInt(mod, 10) || mod);
    }
    return "";
  },

  /**
   * Projeta os 41 campos brutos do DTO oficial para ~18 campos compactos exigidos pela IN 65/2021 Art. 3º.
   */
  projetarRegistroApi(raw) {
    if (!raw || typeof raw !== "object") return null;
    const modCode = String(
      raw.modalidade !== undefined && raw.modalidade !== null
        ? raw.modalidade
        : this._extrairModalidadeIdCompra(raw.idCompra)
    ).trim();
    const modNome = this.MODALIDADES_MAP[modCode] || (modCode ? `Mod. ${modCode}` : "-");
    const desc = String(raw.descricaoItem || raw.descricaoDetalhadaItem || "").trim();

    return {
      idCompra: String(raw.idCompra || ""),
      numeroItemCompra: raw.numeroItemCompra !== undefined ? raw.numeroItemCompra : null,
      modalidade: modCode,
      modalidadeNome: modNome,
      forma: String(raw.forma || ""),
      dataCompra: raw.dataCompra ? String(raw.dataCompra).slice(0, 10) : "",
      dataResultado: raw.dataResultado ? String(raw.dataResultado).slice(0, 10) : "",
      codigoItemCatalogo: raw.codigoItemCatalogo !== undefined && raw.codigoItemCatalogo !== null ? String(raw.codigoItemCatalogo) : "",
      codigoPdm: raw.codigoPdm !== undefined && raw.codigoPdm !== null ? String(raw.codigoPdm) : "",
      nomePdm: String(raw.nomePdm || "").slice(0, 100),
      descricaoItem: desc.length > 160 ? desc.slice(0, 157) + "..." : desc,
      siglaUnidadeFornecimento: String(raw.siglaUnidadeFornecimento || raw.siglaUnidadeMedida || "").trim(),
      nomeUnidadeFornecimento: String(raw.nomeUnidadeFornecimento || "").trim(),
      capacidadeUnidadeFornecimento: raw.capacidadeUnidadeFornecimento !== undefined && raw.capacidadeUnidadeFornecimento !== null ? Number(raw.capacidadeUnidadeFornecimento) : null,
      siglaUnidadeMedida: String(raw.siglaUnidadeMedida || "").trim(),
      quantidade: Number(raw.quantidade || 0),
      precoUnitario: Number(raw.precoUnitario || 0),
      niFornecedor: String(raw.niFornecedor || ""),
      nomeFornecedor: String(raw.nomeFornecedor || "").slice(0, 90),
      marca: String(raw.marca || "").slice(0, 60),
      codigoUasg: String(raw.codigoUasg || ""),
      nomeUasg: String(raw.nomeUasg || "").slice(0, 90),
      nomeOrgao: String(raw.nomeOrgao || "").slice(0, 90),
      municipio: String(raw.municipio || ""),
      estado: String(raw.estado || ""),
      esfera: String(raw.esfera || ""),
      percentualMaiorDesconto: raw.percentualMaiorDesconto !== undefined && raw.percentualMaiorDesconto !== null ? Number(raw.percentualMaiorDesconto) : 0,
      fonte: "Inciso I - Painel de Preços",
      origem: "api",
      incluido: true,
      motivoDescarte: ""
    };
  },

  _formatarUnidadeCapacidade(amostra) {
    if (!amostra) return "-";
    const sigla = amostra.siglaUnidadeFornecimento || amostra.unidade || "-";
    const cap = Number(amostra.capacidadeUnidadeFornecimento || 0);
    const unMed = amostra.siglaUnidadeMedida || "";
    if (cap > 0 && unMed && unMed.toUpperCase() !== sigla.toUpperCase()) {
      return `${sigla} (${cap} ${unMed})`;
    }
    return sigla;
  },

  /**
   * Aplica saneamento transparente: marca amostras inválidas/divergentes/outliers com justificativa,
   * sem jamais apagar silenciosamente da série coletada (IN 65/2021 Art. 6º, caput e § 3º).
   */
  aplicarSaneamentoAutomatico(amostras, unidadeDemanda, regraOutlier = "nenhum", dataLimiteIso = "") {
    const lista = (Array.isArray(amostras) ? amostras : []).map(a => ({ ...a }));
    const unDemNorm = this.normalizarUnidade(unidadeDemanda);

    // Primeiro passo: validações intrínsecas (preço <= 0, maior desconto, data > 12m)
    const candidatosValidos = [];
    for (const a of lista) {
      if (a.origem === "manual") {
        if (!Number(a.precoUnitario) || Number(a.precoUnitario) <= 0) {
          a.incluido = false;
          a.motivoDescarte = "Preço unitário nulo ou inválido";
        } else {
          a.incluido = true;
          a.motivoDescarte = "";
          candidatosValidos.push(a);
        }
        continue;
      }

      if (!Number(a.precoUnitario) || Number(a.precoUnitario) <= 0) {
        a.incluido = false;
        a.motivoDescarte = "Preço unitário nulo ou inválido";
        continue;
      }

      if (Number(a.percentualMaiorDesconto || 0) > 0) {
        a.incluido = false;
        a.motivoDescarte = "Contratação por maior desconto — verificar preço unitário";
        continue;
      }

      if (dataLimiteIso && a.dataResultado && String(a.dataResultado).slice(0, 10) < dataLimiteIso) {
        a.incluido = false;
        a.motivoDescarte = "Homologação/resultado anterior ao limite de 12 meses (Art. 5º, I)";
        continue;
      }

      a.incluido = true;
      a.motivoDescarte = "";
      candidatosValidos.push(a);
    }

    // Segundo passo: compatibilidade de unidade (só descarta unidade divergente se existir >= 1 amostra na unidade da demanda)
    if (unDemNorm) {
      const apiCandidatos = candidatosValidos.filter(a => a.origem !== "manual");
      const temMesmaUnidade = apiCandidatos.some(a => this.normalizarUnidade(a.siglaUnidadeFornecimento) === unDemNorm);
      if (temMesmaUnidade) {
        for (const a of apiCandidatos) {
          const unAmostra = this.normalizarUnidade(a.siglaUnidadeFornecimento);
          if (unAmostra && unAmostra !== unDemNorm) {
            a.incluido = false;
            a.motivoDescarte = `Unidade de fornecimento divergente (${a.siglaUnidadeFornecimento} ≠ ${unidadeDemanda})`;
          }
        }
      }
    }

    // Terceiro passo: critério estatístico opcional de outliers (IQR ou ±50% da mediana)
    const restantes = lista.filter(a => a.incluido && a.origem !== "manual");
    if (regraOutlier === "iqr" && restantes.length >= 4) {
      const vals = restantes.map(a => Number(a.precoUnitario)).sort((x, y) => x - y);
      const q1 = vals[Math.floor((vals.length - 1) * 0.25)];
      const q3 = vals[Math.floor((vals.length - 1) * 0.75)];
      const iqr = q3 - q1;
      const limInf = q1 - 1.5 * iqr;
      const limSup = q3 + 1.5 * iqr;
      for (const a of restantes) {
        const p = Number(a.precoUnitario);
        if (p < limInf || p > limSup) {
          a.incluido = false;
          a.motivoDescarte = p > limSup
            ? "Valor excessivamente elevado (critério IQR — Art. 6º, caput)"
            : "Valor potencialmente inexequível (critério IQR — Art. 6º, caput)";
        }
      }
    } else if (regraOutlier === "mediana50" && restantes.length >= 3) {
      const stats = this.calcularEstatisticas(restantes.map(a => a.precoUnitario));
      const limInf = stats.mediana * 0.5;
      const limSup = stats.mediana * 1.5;
      for (const a of restantes) {
        const p = Number(a.precoUnitario);
        if (p < limInf || p > limSup) {
          a.incluido = false;
          a.motivoDescarte = p > limSup
            ? "Valor excessivamente elevado (> +50% da mediana — Art. 6º, caput)"
            : "Valor potencialmente inexequível (< -50% da mediana — Art. 6º, caput)";
        }
      }
    }

    return lista;
  },

  avaliarConformidadeItem(itemPesquisa) {
    const amostras = Array.isArray(itemPesquisa?.amostras) ? itemPesquisa.amostras : [];
    const incluidas = amostras.filter(a => a && a.incluido && Number(a.precoUnitario) > 0);
    const stats = this.calcularEstatisticas(incluidas.map(a => a.precoUnitario));
    const metodo = itemPesquisa?.metodo || this._estado.parametros.metodoPadrao || "media";

    let valorAdotado = 0;
    if (stats.n > 0) {
      if (metodo === "mediana") valorAdotado = stats.mediana;
      else if (metodo === "menor") valorAdotado = stats.menor;
      else valorAdotado = stats.media;
    }

    const somenteIncisoI = incluidas.length > 0 && incluidas.every(a => a.origem !== "manual");
    const alertaArt6Par6 = Boolean(
      somenteIncisoI &&
      metodo === "media" &&
      stats.n > 0 &&
      stats.media > stats.mediana + 0.005
    );
    const alertaCvAlto = stats.n >= 2 && stats.cvPercent > 25;
    const alertaMenosDe3 = stats.n < 3;
    const semCodigoCatalogo = !this._isCodigoCatalogoValido(itemPesquisa?.codigo_pesquisa);

    return {
      stats,
      metodo,
      valorAdotado: Number(valorAdotado.toFixed(2)),
      somenteIncisoI,
      alertaArt6Par6,
      alertaCvAlto,
      alertaMenosDe3,
      semCodigoCatalogo
    };
  },

  _isCodigoCatalogoValido(cod) {
    const s = String(cod || "").trim();
    return /^\d{3,10}$/.test(s);
  },

  obterUrlProxyOficial() {
    if (typeof window !== "undefined" && window.GOOGLE_APPS_SCRIPT_URL) return window.GOOGLE_APPS_SCRIPT_URL;
    return "https://script.google.com/macros/s/AKfycbzzSh0_Am_mrEzRPoJhPzZN20R2n_4QBGpZTkJOxrtvLkUUI-7LpJkSbN8vN93uwkFn/exec";
  },

  obterUrlProxy() {
    const custom = typeof localStorage !== "undefined" ? localStorage.getItem("gas_webhook_url") : "";
    if (custom && custom.trim()) return custom.trim();
    return this.obterUrlProxyOficial();
  },

  async _fetchProxyJson(baseUrl, queryString) {
    const resp = await fetch(`${baseUrl}?${queryString}`, {
      method: "GET",
      credentials: "omit",
      redirect: "follow"
    });
    if (!resp.ok) {
      throw new Error(`Erro HTTP ${resp.status} ao consultar proxy do Painel de Preços.`);
    }
    const json = await resp.json();
    if (json && json.status === "online" && !json.pesquisaPrecoDisponivel) {
      const err = new Error("O Google Apps Script ainda está na versão antiga. Atualize o Code.gs e publique uma 'Nova versão'.");
      err.proxyDesatualizado = true;
      throw err;
    }
    if (json && json.ok === false) {
      const msg = json.message || (json.data && json.data.message) || `Falha na API Compras.gov.br (HTTP ${json.httpStatus || "?"}).`;
      throw new Error(msg);
    }
    return json && json.data !== undefined ? json.data : json;
  },

  /**
   * Chamada CORS simples (sem cabeçalhos customizados e sem cookies Google, evita OPTIONS e conflito multi-conta).
   */
  async chamarProxy(action, paramsObj = {}) {
    if (!this._isAdmin()) {
      throw new Error("Acesso restrito a administradores.");
    }
    const base = this.obterUrlProxy();
    const oficial = this.obterUrlProxyOficial();
    const qs = new URLSearchParams({ action });
    Object.entries(paramsObj).forEach(([k, v]) => {
      if (v !== undefined && v !== null && String(v).trim() !== "") {
        qs.set(k, String(v).trim());
      }
    });
    const queryString = qs.toString();

    try {
      const data = await this._fetchProxyJson(base, queryString);
      this._estado.proxyDesatualizado = false;
      return data;
    } catch (errPrimario) {
      if (base !== oficial) {
        console.warn("Proxy customizado falhou, tentando URL oficial do Apps Script:", errPrimario);
        try {
          const dataFallback = await this._fetchProxyJson(oficial, queryString);
          this._estado.proxyDesatualizado = false;
          return dataFallback;
        } catch (errFallback) {
          this._estado.proxyDesatualizado = Boolean(errFallback.proxyDesatualizado);
          throw errFallback;
        }
      }
      this._estado.proxyDesatualizado = Boolean(errPrimario.proxyDesatualizado);
      throw errPrimario;
    }
  },

  async abrirModalPesquisa(demandaId) {
    if (!this._isAdmin()) {
      if (typeof mostrarToast === "function") {
        mostrarToast("Apenas administradores podem realizar pesquisa de mercado.", "error");
      }
      return;
    }

    const modal = document.getElementById("modalPesquisaMercado");
    if (!modal) return;

    // Localiza a demanda somente para leitura (nunca altera demandas_dfd)
    let demanda = null;
    try {
      const locais = JSON.parse(localStorage.getItem("solicitacoes_iad") || "[]");
      demanda = locais.find(s => String(s.id) === String(demandaId)) || null;
    } catch (e) {}

    if (!demanda && typeof demandasSupabase !== "undefined") {
      try {
        const todas = await demandasSupabase.listarDemandas();
        if (Array.isArray(todas)) {
          const encontrada = todas.find(d => String(d.id) === String(demandaId));
          if (encontrada) {
            demanda = typeof normalizarDemandaSupabase === "function"
              ? normalizarDemandaSupabase(encontrada)
              : encontrada;
          }
        }
      } catch (e) {}
    }

    if (!demanda) {
      if (typeof mostrarToast === "function") {
        mostrarToast("Demanda não encontrada para pesquisa de mercado.", "error");
      }
      return;
    }

    const datas = this._datasPadrao(12);
    this._estado = {
      demanda,
      pesquisaId: null,
      statusPesquisa: "Rascunho",
      snapshotDivergente: false,
      tabelaSupabaseAusente: false,
      proxyDesatualizado: false,
      ultimoErroGeral: "",
      consultando: false,
      itens: [],
      itemExpandidoIdx: null,
      observacoesMetodologia: "",
      parametros: {
        meses: 12,
        dataInicio: datas.dataInicio,
        dataFim: datas.dataFim,
        estado: "",
        esfera: "",
        modalidade: "",
        regraOutlier: "nenhum",
        metodoPadrao: "media"
      }
    };

    modal.classList.add("open", "show");
    modal.style.display = "flex";
    const bodyEl = document.getElementById("conteudoModalPesquisaMercado");
    if (bodyEl) {
      bodyEl.innerHTML = `<div style="text-align:center; padding: 3rem; color: #64748b;">Carregando dados da demanda #${this._escapeHtml(demanda.id)} e histórico de pesquisa...</div>`;
    }

    const salva = await this.carregarPesquisaSalva(demanda.id);
    const hashAtual = this.calcularSnapshotHash(demanda);

    if (salva && Array.isArray(salva.itens_pesquisa) && salva.itens_pesquisa.length > 0) {
      this._estado.pesquisaId = salva.id || null;
      this._estado.statusPesquisa = salva.status_pesquisa || "Rascunho";
      this._estado.observacoesMetodologia = salva.observacoes_metodologia || "";
      if (salva.parametros && typeof salva.parametros === "object") {
        this._estado.parametros = { ...this._estado.parametros, ...salva.parametros };
      }
      if (salva.metodo_padrao) {
        this._estado.parametros.metodoPadrao = salva.metodo_padrao;
      }
      this._estado.snapshotDivergente = Boolean(salva.demanda_snapshot_hash && salva.demanda_snapshot_hash !== hashAtual);
      this._estado.itens = salva.itens_pesquisa.map(it => ({ ...it }));
    } else {
      const catDemanda = String(demanda.categoria || "").toLowerCase();
      this._estado.itens = (Array.isArray(demanda.itens) ? demanda.itens : []).map((it, idx) => {
        const catItem = String(it.categoria_item || catDemanda || "").toLowerCase();
        const tipoItem = catItem.includes("servi") ? "servico" : "material";
        const vUnitSol = Number(it.valor_unitario_estimado !== undefined ? it.valor_unitario_estimado : (it.valor_unitario || 0));
        const qtd = Math.max(1, Number(it.quantidade || 1));
        const codOrig = String(it.codigo || "").trim();
        return {
          indice: idx,
          codigo_original: codOrig,
          codigo_pesquisa: this._isCodigoCatalogoValido(codOrig) ? codOrig : "",
          tipo_item: tipoItem,
          codigo_pdm: "",
          nome_pdm: "",
          descricao: String(it.descricao || "Item"),
          unidade: String(it.unidade || "UN"),
          quantidade: qtd,
          valor_solicitante: vUnitSol,
          metodo: "media",
          consultado_em: null,
          total_registros_api: 0,
          erro_consulta: "",
          amostras: []
        };
      });
    }

    this.renderizarModal();
  },

  fecharModalPesquisa() {
    const modal = document.getElementById("modalPesquisaMercado");
    if (modal) {
      modal.classList.remove("open", "show");
      modal.style.display = "";
    }
  },

  _sincronizarFiltrosDoDom() {
    const getVal = (id) => document.getElementById(id)?.value;
    const mesesEl = getVal("pmFiltroMeses");
    const inicioEl = getVal("pmFiltroDataInicio");
    const fimEl = getVal("pmFiltroDataFim");
    const ufEl = getVal("pmFiltroUf");
    const esferaEl = getVal("pmFiltroEsfera");
    const modEl = getVal("pmFiltroModalidade");
    const outEl = getVal("pmFiltroOutlier");
    const metEl = getVal("pmFiltroMetodoPadrao");
    const obsEl = getVal("pmObservacoesMetodologia");

    if (mesesEl !== undefined) this._estado.parametros.meses = Number(mesesEl) || 12;
    if (inicioEl !== undefined) this._estado.parametros.dataInicio = inicioEl;
    if (fimEl !== undefined) this._estado.parametros.dataFim = fimEl;
    if (ufEl !== undefined) this._estado.parametros.estado = ufEl;
    if (esferaEl !== undefined) this._estado.parametros.esfera = esferaEl;
    if (modEl !== undefined) this._estado.parametros.modalidade = modEl;
    if (outEl !== undefined) this._estado.parametros.regraOutlier = outEl;
    if (metEl !== undefined) this._estado.parametros.metodoPadrao = metEl;
    if (obsEl !== undefined) this._estado.observacoesMetodologia = obsEl;
  },

  onAlterarPeriodoMeses() {
    const meses = Number(document.getElementById("pmFiltroMeses")?.value || 12);
    this._estado.parametros.meses = meses;
    if (meses > 0) {
      const datas = this._datasPadrao(meses);
      this._estado.parametros.dataInicio = datas.dataInicio;
      this._estado.parametros.dataFim = datas.dataFim;
      const inIni = document.getElementById("pmFiltroDataInicio");
      const inFim = document.getElementById("pmFiltroDataFim");
      if (inIni) inIni.value = datas.dataInicio;
      if (inFim) inFim.value = datas.dataFim;
    }
  },

  onAlterarMetodoPadrao() {
    const novoMetodo = document.getElementById("pmFiltroMetodoPadrao")?.value || "media";
    this._estado.parametros.metodoPadrao = novoMetodo;
    this._estado.itens.forEach(it => {
      it.metodo = novoMetodo;
    });
    this.renderizarModal();
  },

  onAlterarRegraOutlier() {
    this._sincronizarFiltrosDoDom();
    const regra = this._estado.parametros.regraOutlier;
    const dataLimiteIso = this._subtrairMesesIso(new Date(), 12);
    this._estado.itens.forEach(it => {
      if (it.amostras && it.amostras.length > 0) {
        it.amostras = this.aplicarSaneamentoAutomatico(it.amostras, it.unidade, regra, dataLimiteIso);
      }
    });
    this.renderizarModal();
  },

  _filtrarModalidadeLocal(registros, modalidadeFiltro) {
    if (!modalidadeFiltro) return registros;
    return registros.filter(r => String(r.modalidade || "") === String(modalidadeFiltro));
  },

  async _consultarApiItem(tipoItem, tipoBusca, codigo, params) {
    if (tipoItem === "servico") {
      return await this.chamarProxy("pesquisa_servico", {
        codigoItemCatalogo: codigo,
        dataCompraInicio: params.dataInicio,
        dataCompraFim: params.dataFim,
        estado: params.estado,
        esfera: params.esfera,
        tamanhoPagina: 500,
        pagina: 1
      });
    }
    return await this.chamarProxy("pesquisa_material", {
      tipo: tipoBusca || "codigoItemCatalogo",
      codigo: codigo,
      dataCompraInicio: params.dataInicio,
      dataCompraFim: params.dataFim,
      estado: params.estado,
      esfera: params.esfera,
      tamanhoPagina: 500,
      pagina: 1
    });
  },

  async executarPesquisaCompleta() {
    if (!this._isAdmin() || this._estado.consultando) return;
    this._sincronizarFiltrosDoDom();

    const itens = this._estado.itens;
    if (!itens || itens.length === 0) return;

    this._estado.consultando = true;
    this._estado.ultimoErroGeral = "";
    this.renderizarModal();

    const params = this._estado.parametros;
    const dataLimiteIso = this._subtrairMesesIso(new Date(), 12);
    const cachePorCodigo = new Map();
    let consultados = 0;
    let errosConsulta = 0;
    let primeiroErro = "";

    try {
      for (let i = 0; i < itens.length; i++) {
        const it = itens[i];
        this._atualizarProgresso(`Consultando Painel de Preços: item ${i + 1} de ${itens.length} (${it.descricao.slice(0, 40)})...`, ((i) / itens.length) * 100);

        if (!this._isCodigoCatalogoValido(it.codigo_pesquisa)) {
          it.erro_consulta = "Item sem código CATMAT/CATSER numérico — use 'Buscar Código' ou '+ Cotação Manual'.";
          it.consultado_em = new Date().toISOString();
          continue;
        }

        const chaveCache = `${it.tipo_item}|codigoItemCatalogo|${it.codigo_pesquisa}|${params.dataInicio}|${params.dataFim}|${params.estado}|${params.esfera}`;
        try {
          let respApi = cachePorCodigo.get(chaveCache);
          if (!respApi) {
            respApi = await this._consultarApiItem(it.tipo_item, "codigoItemCatalogo", it.codigo_pesquisa, params);
            cachePorCodigo.set(chaveCache, respApi);
          }

          const brutos = Array.isArray(respApi?.resultado) ? respApi.resultado : [];
          let projetados = brutos
            .map(r => this.projetarRegistroApi(r))
            .filter(Boolean);

          if (params.modalidade) {
            projetados = this._filtrarModalidadeLocal(projetados, params.modalidade);
          }

          // Preserva cotações manuais eventualmente já inseridas pelo administrador
          const manuaisExistentes = (Array.isArray(it.amostras) ? it.amostras : []).filter(a => a.origem === "manual");
          const apiLimitados = projetados.slice(0, this.MAX_AMOSTRAS_POR_ITEM);

          if (apiLimitados.length > 0 && apiLimitados[0].codigoPdm) {
            it.codigo_pdm = apiLimitados[0].codigoPdm;
            it.nome_pdm = apiLimitados[0].nomePdm || "";
          }

          const combinadas = [...apiLimitados, ...manuaisExistentes];
          it.amostras = this.aplicarSaneamentoAutomatico(combinadas, it.unidade, params.regraOutlier, dataLimiteIso);
          it.total_registros_api = Number(respApi?.totalRegistros || brutos.length || 0);
          it.erro_consulta = "";
          it.consultado_em = new Date().toISOString();
          consultados++;
        } catch (err) {
          errosConsulta++;
          const msgErr = err.message || "Falha ao consultar API.";
          if (!primeiroErro) primeiroErro = msgErr;
          it.erro_consulta = msgErr;
          it.consultado_em = new Date().toISOString();
          if (this._estado.proxyDesatualizado) {
            break;
          }
        }
      }

      if (errosConsulta > 0 && consultados === 0) {
        this._estado.ultimoErroGeral = primeiroErro;
      }

      this._atualizarProgresso(`Consulta concluída (${consultados} item(ns) consultado(s)).`, 100);
      if (typeof mostrarToast === "function" && !this._estado.proxyDesatualizado) {
        if (consultados === 0 && errosConsulta > 0) {
          mostrarToast(`❌ Nenhum item pôde ser consultado: ${primeiroErro}`, "error");
        } else if (errosConsulta > 0) {
          mostrarToast(`Atenção: ${consultados} item(ns) consultado(s), mas ${errosConsulta} falharam (${primeiroErro}).`, "warning");
        } else {
          mostrarToast(`✓ Pesquisa concluída! ${consultados} item(ns) consultado(s) no Painel de Preços.`, "success");
        }
      }
    } finally {
      this._estado.consultando = false;
      this.renderizarModal();
    }
  },

  async consultarItemUnico(itemIdx) {
    if (!this._isAdmin() || this._estado.consultando) return;
    this._sincronizarFiltrosDoDom();
    const it = this._estado.itens[itemIdx];
    if (!it) return;

    if (!this._isCodigoCatalogoValido(it.codigo_pesquisa)) {
      if (typeof mostrarToast === "function") {
        mostrarToast("Informe ou busque um código CATMAT/CATSER numérico antes de consultar.", "warning");
      }
      return;
    }

    this._estado.consultando = true;
    this.renderizarModal();
    this._atualizarProgresso(`Consultando item #${itemIdx + 1} (${it.codigo_pesquisa})...`, 50);

    try {
      const params = this._estado.parametros;
      const dataLimiteIso = this._subtrairMesesIso(new Date(), 12);
      const respApi = await this._consultarApiItem(it.tipo_item, "codigoItemCatalogo", it.codigo_pesquisa, params);
      const brutos = Array.isArray(respApi?.resultado) ? respApi.resultado : [];
      let projetados = brutos.map(r => this.projetarRegistroApi(r)).filter(Boolean);
      if (params.modalidade) {
        projetados = this._filtrarModalidadeLocal(projetados, params.modalidade);
      }

      const manuaisExistentes = (Array.isArray(it.amostras) ? it.amostras : []).filter(a => a.origem === "manual");
      const apiLimitados = projetados.slice(0, this.MAX_AMOSTRAS_POR_ITEM);
      if (apiLimitados.length > 0 && apiLimitados[0].codigoPdm) {
        it.codigo_pdm = apiLimitados[0].codigoPdm;
        it.nome_pdm = apiLimitados[0].nomePdm || "";
      }

      it.amostras = this.aplicarSaneamentoAutomatico([...apiLimitados, ...manuaisExistentes], it.unidade, params.regraOutlier, dataLimiteIso);
      it.total_registros_api = Number(respApi?.totalRegistros || brutos.length || 0);
      it.erro_consulta = "";
      it.consultado_em = new Date().toISOString();
      if (typeof mostrarToast === "function") {
        mostrarToast(`✓ Item #${itemIdx + 1} atualizado (${it.total_registros_api} registro(s) no Painel de Preços).`, "success");
      }
    } catch (err) {
      it.erro_consulta = err.message || "Falha ao consultar API.";
      if (typeof mostrarToast === "function") mostrarToast(it.erro_consulta, "error");
    } finally {
      this._estado.consultando = false;
      this.renderizarModal();
    }
  },

  async ampliarPorPdm(itemIdx) {
    if (!this._isAdmin() || this._estado.consultando) return;
    this._sincronizarFiltrosDoDom();
    const it = this._estado.itens[itemIdx];
    if (!it || it.tipo_item === "servico") return;

    this._estado.consultando = true;
    this.renderizarModal();
    this._atualizarProgresso(`Buscando PDM do item ${it.codigo_pesquisa}...`, 40);

    try {
      let codigoPdm = it.codigo_pdm;
      if (!codigoPdm && this._isCodigoCatalogoValido(it.codigo_pesquisa)) {
        const infoCat = await this.chamarProxy("buscar_catmat", {
          codigoItem: it.codigo_pesquisa,
          tamanhoPagina: 10,
          pagina: 1
        });
        const listaCat = Array.isArray(infoCat?.resultado) ? infoCat.resultado : [];
        if (listaCat.length > 0 && listaCat[0].codigoPdm) {
          codigoPdm = String(listaCat[0].codigoPdm);
          it.codigo_pdm = codigoPdm;
          it.nome_pdm = String(listaCat[0].nomePdm || "");
        }
      }

      if (!codigoPdm) {
        if (typeof mostrarToast === "function") {
          mostrarToast("Não foi possível identificar o PDM deste item para ampliar a busca.", "warning");
        }
        return;
      }

      const params = this._estado.parametros;
      const dataLimiteIso = this._subtrairMesesIso(new Date(), 12);
      const respPdm = await this._consultarApiItem("material", "codigoPdm", codigoPdm, params);
      const brutos = Array.isArray(respPdm?.resultado) ? respPdm.resultado : [];
      let projetados = brutos.map(r => this.projetarRegistroApi(r)).filter(Boolean);
      if (params.modalidade) {
        projetados = this._filtrarModalidadeLocal(projetados, params.modalidade);
      }
      projetados.forEach(p => {
        p.fonte = `Inciso I - Painel de Preços (PDM ${codigoPdm})`;
      });

      const existentes = Array.isArray(it.amostras) ? it.amostras : [];
      const chaves = new Set(existentes.map(a => `${a.idCompra}|${a.numeroItemCompra}|${a.precoUnitario}`));
      const novos = projetados.filter(p => !chaves.has(`${p.idCompra}|${p.numeroItemCompra}|${p.precoUnitario}`));
      const combinados = [...existentes, ...novos].slice(0, this.MAX_AMOSTRAS_POR_ITEM);

      it.amostras = this.aplicarSaneamentoAutomatico(combinados, it.unidade, params.regraOutlier, dataLimiteIso);
      it.total_registros_api = Math.max(Number(it.total_registros_api || 0), Number(respPdm?.totalRegistros || brutos.length || 0));
      it.erro_consulta = "";
      it.consultado_em = new Date().toISOString();

      if (typeof mostrarToast === "function") {
        mostrarToast(`✓ Busca ampliada pelo PDM ${codigoPdm} (${it.nome_pdm || "mesmo grupo"}) concluída!`, "success");
      }
    } catch (err) {
      it.erro_consulta = err.message || "Falha ao ampliar busca por PDM.";
      if (typeof mostrarToast === "function") mostrarToast(it.erro_consulta, "error");
    } finally {
      this._estado.consultando = false;
      this.renderizarModal();
    }
  },

  alternarExpandirItem(idx) {
    this._sincronizarFiltrosDoDom();
    this._estado.itemExpandidoIdx = this._estado.itemExpandidoIdx === idx ? null : idx;
    this.renderizarModal();
  },

  alterarMetodoItem(itemIdx, novoMetodo) {
    if (!this._estado.itens[itemIdx]) return;
    this._sincronizarFiltrosDoDom();
    this._estado.itens[itemIdx].metodo = novoMetodo;
    this.renderizarModal();
  },

  alternarAmostra(itemIdx, amostraIdx, incluir) {
    const it = this._estado.itens[itemIdx];
    if (!it || !it.amostras || !it.amostras[amostraIdx]) return;
    this._sincronizarFiltrosDoDom();
    const am = it.amostras[amostraIdx];
    am.incluido = Boolean(incluir);
    if (!am.incluido && !am.motivoDescarte) {
      am.motivoDescarte = "Desconsiderado manualmente na análise crítica (Art. 6º, caput)";
    } else if (am.incluido) {
      am.motivoDescarte = "";
    }
    this.renderizarModal();
  },

  alterarMotivoDescarte(itemIdx, amostraIdx, motivo) {
    const it = this._estado.itens[itemIdx];
    if (!it || !it.amostras || !it.amostras[amostraIdx]) return;
    it.amostras[amostraIdx].motivoDescarte = String(motivo || "");
  },

  abrirModalBuscaCatalogo(itemIdx) {
    if (!this._isAdmin()) return;
    const it = this._estado.itens[itemIdx];
    if (!it) return;
    const modal = document.getElementById("modalBuscaCatalogoGov");
    if (!modal) return;

    document.getElementById("pmBuscaCatItemIdx").value = String(itemIdx);
    document.getElementById("pmBuscaCatTipo").value = it.tipo_item || "material";
    document.getElementById("pmBuscaCatTermo").value = it.descricao ? it.descricao.split(",")[0].slice(0, 60) : "";
    document.getElementById("pmBuscaCatCodigoManual").value = this._isCodigoCatalogoValido(it.codigo_pesquisa) ? it.codigo_pesquisa : "";
    document.getElementById("pmBuscaCatResultados").innerHTML = `<div style="text-align:center; padding: 1.5rem; color: #64748b; font-size: 0.85rem;">Digite uma palavra-chave e clique em <strong>Pesquisar no Catálogo Gov.br</strong> ou informe diretamente o código CATMAT/CATSER abaixo.</div>`;

    modal.classList.add("open", "show");
    modal.style.display = "flex";
    if (window.lucide && typeof window.lucide.createIcons === "function") window.lucide.createIcons();
  },

  fecharModalBuscaCatalogo() {
    const modal = document.getElementById("modalBuscaCatalogoGov");
    if (modal) {
      modal.classList.remove("open", "show");
      modal.style.display = "";
    }
  },

  _normalizarTextoBusca(str) {
    return String(str || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
  },

  _buscarNoCatalogoLocal(termo, limite = 25) {
    const raw = (typeof window !== "undefined" && Array.isArray(window.CATALOGO_ITENS)) ? window.CATALOGO_ITENS : [];
    const palavras = this._normalizarTextoBusca(termo).split(/\s+/).filter(Boolean);
    if (palavras.length === 0 || raw.length === 0) return [];

    const encontrados = [];
    for (let i = 0; i < raw.length; i++) {
      const r = raw[i];
      const texto = this._normalizarTextoBusca(`${r[5] || ""} ${r[6] || ""} ${r[4] || ""}`);
      if (palavras.every(p => texto.includes(p))) {
        encontrados.push({
          codigoItem: String(r[5] || ""),
          descricaoItem: String(r[6] || ""),
          subelemento: String(r[4] || ""),
          unidade: String(r[7] || "UN")
        });
        if (encontrados.length >= limite) break;
      }
    }
    return encontrados;
  },

  async executarBuscaCatalogoGov() {
    if (!this._isAdmin()) return;
    const tipo = document.getElementById("pmBuscaCatTipo")?.value || "material";
    const termo = (document.getElementById("pmBuscaCatTermo")?.value || "").trim();
    const resEl = document.getElementById("pmBuscaCatResultados");
    if (!termo || termo.length < 2) {
      if (typeof mostrarToast === "function") mostrarToast("Digite pelo menos 2 caracteres para pesquisar.", "warning");
      return;
    }

    const itemIdx = Number(document.getElementById("pmBuscaCatItemIdx")?.value || 0);
    const linkCatalogoOficial = `<a href="https://catalogo.compras.gov.br/cnbs-web/busca" target="_blank" rel="noopener noreferrer" style="color: #1e40af; font-weight: 700; text-decoration: underline;">Catálogo Oficial Compras.gov.br (CATMAT/CATSER)</a>`;
    const termoNumerico = this._isCodigoCatalogoValido(termo);

    if (tipo === "servico" && !termoNumerico) {
      if (resEl) {
        resEl.innerHTML = `<div style="padding: 1.25rem; color: #334155; font-size: 0.84rem; line-height: 1.5;">
          A API pública do Compras.gov.br para serviços (CATSER) aceita apenas consulta por <strong>código numérico</strong>.<br>
          Consulte o código do serviço no ${linkCatalogoOficial} e informe o número no campo abaixo (ou digite o código diretamente na caixa acima).
        </div>`;
      }
      return;
    }

    if (resEl) resEl.innerHTML = `<div style="text-align:center; padding: 1.5rem; color: #64748b;">Pesquisando no catálogo...</div>`;

    try {
      let lista = [];
      let origemLabel = "Compras.gov.br";

      if (tipo === "material") {
        if (termoNumerico) {
          const resp = await this.chamarProxy("buscar_catmat", {
            codigoItem: termo,
            tamanhoPagina: 10,
            pagina: 1
          });
          lista = Array.isArray(resp?.resultado) ? resp.resultado : [];
          if (lista.length === 0) {
            lista = this._buscarNoCatalogoLocal(termo, 25);
            origemLabel = "Catálogo Local UFJF";
          }
        } else {
          lista = this._buscarNoCatalogoLocal(termo, 25);
          origemLabel = "Catálogo Local UFJF";
        }
      } else {
        const resp = await this.chamarProxy("buscar_catser", {
          codigoServico: termo,
          tamanhoPagina: 10,
          pagina: 1
        });
        lista = Array.isArray(resp?.resultado) ? resp.resultado : [];
      }

      if (lista.length === 0) {
        if (resEl) {
          resEl.innerHTML = `<div style="text-align:center; padding: 1.25rem; color: #475569; font-size: 0.84rem; line-height: 1.5;">
            Nenhum item encontrado para "<strong>${this._escapeHtml(termo)}</strong>".<br>
            Você pode consultar o código exato no ${linkCatalogoOficial} e digitá-lo no campo abaixo.
          </div>`;
        }
        return;
      }

      resEl.innerHTML = `
        <div style="padding: 0.45rem 0.75rem; background: #f8fafc; border-bottom: 1px solid #e2e8f0; font-size: 0.75rem; color: #475569;">
          Fonte: <strong>${this._escapeHtml(origemLabel)}</strong> &bull; ${lista.length} resultado(s)
        </div>
        <table class="items-table" style="font-size: 0.8rem;">
          <thead>
            <tr>
              <th style="width: 90px;">Código</th>
              <th>Descrição Oficial</th>
              <th style="width: 90px; text-align: center;">Ação</th>
            </tr>
          </thead>
          <tbody>
            ${lista.map(r => {
              const cod = tipo === "servico" ? (r.codigoServico || r.codigoItem) : (r.codigoItem || r.codigoItemCatalogo);
              const desc = tipo === "servico"
                ? (r.descricaoServico || r.nomeServico || r.nomeClasse || "Serviço")
                : (r.descricaoItem || "");
              const extra = r.codigoPdm
                ? `PDM ${r.codigoPdm}${r.nomePdm ? " - " + r.nomePdm : ""}`
                : (r.subelemento ? `${r.subelemento} (${r.unidade || "UN"})` : (r.nomeClasse || ""));
              return `
                <tr>
                  <td style="font-weight: 700; color: #1e3a8a;">${this._escapeHtml(cod)}</td>
                  <td>
                    <div>${this._escapeHtml(desc)}</div>
                    ${extra ? `<div style="font-size: 0.72rem; color: #64748b;">${this._escapeHtml(extra)}</div>` : ""}
                  </td>
                  <td style="text-align: center;">
                    <button type="button" class="btn btn-primary" style="padding: 0.25rem 0.6rem; font-size: 0.75rem;" onclick="pesquisaMercadoService.aplicarCodigoCatalogo(${itemIdx}, '${this._escapeHtml(cod)}', '${this._escapeHtml(tipo)}', '${this._escapeHtml(r.codigoPdm || "")}')">
                      Usar
                    </button>
                  </td>
                </tr>
              `;
            }).join("")}
          </tbody>
        </table>
      `;
    } catch (err) {
      if (resEl) resEl.innerHTML = `<div style="text-align:center; padding: 1.5rem; color: #dc2626;">${this._escapeHtml(err.message)}</div>`;
    }
  },

  aplicarCodigoManualCatalogo() {
    const itemIdx = Number(document.getElementById("pmBuscaCatItemIdx")?.value || 0);
    const tipo = document.getElementById("pmBuscaCatTipo")?.value || "material";
    const codigo = (document.getElementById("pmBuscaCatCodigoManual")?.value || "").trim();
    if (!this._isCodigoCatalogoValido(codigo)) {
      if (typeof mostrarToast === "function") mostrarToast("Informe um código numérico válido (CATMAT/CATSER).", "error");
      return;
    }
    this.aplicarCodigoCatalogo(itemIdx, codigo, tipo, "");
  },

  async aplicarCodigoCatalogo(itemIdx, codigo, tipoItem, codigoPdm) {
    const it = this._estado.itens[itemIdx];
    if (!it) return;
    it.codigo_pesquisa = String(codigo).trim();
    it.tipo_item = tipoItem === "servico" ? "servico" : "material";
    if (codigoPdm) it.codigo_pdm = String(codigoPdm);
    it.erro_consulta = "";
    this.fecharModalBuscaCatalogo();
    await this.consultarItemUnico(itemIdx);
  },

  abrirModalCotacaoManual(itemIdx) {
    if (!this._isAdmin()) return;
    const it = this._estado.itens[itemIdx];
    if (!it) return;
    const modal = document.getElementById("modalCotacaoManual");
    if (!modal) return;

    document.getElementById("pmCotManualItemIdx").value = String(itemIdx);
    document.getElementById("pmCotManualItemLabel").textContent = `Item #${itemIdx + 1}: ${it.descricao}`;
    document.getElementById("pmCotManualFonte").value = "Inciso IV - Fornecedor";
    document.getElementById("pmCotManualFornecedor").value = "";
    document.getElementById("pmCotManualCnpj").value = "";
    document.getElementById("pmCotManualPreco").value = "";
    document.getElementById("pmCotManualData").value = new Date().toISOString().slice(0, 10);
    document.getElementById("pmCotManualLink").value = "";
    document.getElementById("pmCotManualJustificativa").value = "";
    this.onAlterarTipoCotacaoManual();

    modal.classList.add("open", "show");
    modal.style.display = "flex";
  },

  fecharModalCotacaoManual() {
    const modal = document.getElementById("modalCotacaoManual");
    if (modal) {
      modal.classList.remove("open", "show");
      modal.style.display = "";
    }
  },

  onAlterarTipoCotacaoManual() {
    const fonte = document.getElementById("pmCotManualFonte")?.value || "";
    const isFornecedor = fonte.includes("Inciso IV");
    const grpJust = document.getElementById("pmCotManualJustGroup");
    const inpJust = document.getElementById("pmCotManualJustificativa");
    if (grpJust) grpJust.style.display = isFornecedor ? "block" : "none";
    if (inpJust) inpJust.required = isFornecedor;
  },

  salvarCotacaoManual(event) {
    if (event) event.preventDefault();
    if (!this._isAdmin()) return;

    const itemIdx = Number(document.getElementById("pmCotManualItemIdx")?.value || 0);
    const it = this._estado.itens[itemIdx];
    if (!it) return;

    const fonte = document.getElementById("pmCotManualFonte")?.value || "Inciso IV - Fornecedor";
    const fornecedor = (document.getElementById("pmCotManualFornecedor")?.value || "").trim();
    const cnpj = (document.getElementById("pmCotManualCnpj")?.value || "").trim();
    const preco = Number(document.getElementById("pmCotManualPreco")?.value || 0);
    const data = (document.getElementById("pmCotManualData")?.value || "").trim() || new Date().toISOString().slice(0, 10);
    const link = (document.getElementById("pmCotManualLink")?.value || "").trim();
    const justificativaEscolha = (document.getElementById("pmCotManualJustificativa")?.value || "").trim();

    if (!fornecedor || preco <= 0) {
      if (typeof mostrarToast === "function") mostrarToast("Informe o fornecedor/site e um preço unitário válido.", "error");
      return;
    }

    if (fonte.includes("Inciso IV") && !justificativaEscolha) {
      if (typeof mostrarToast === "function") mostrarToast("IN 65/2021 Art. 3º VIII: Informe a justificativa da escolha do fornecedor.", "error");
      return;
    }

    if (!Array.isArray(it.amostras)) it.amostras = [];
    it.amostras.push({
      idCompra: link ? `REF-EXT` : `COT-DIR`,
      numeroItemCompra: null,
      modalidade: "",
      modalidadeNome: fonte,
      forma: "Cotação Manual",
      dataCompra: data,
      dataResultado: data,
      codigoItemCatalogo: it.codigo_pesquisa || "",
      codigoPdm: it.codigo_pdm || "",
      nomePdm: it.nome_pdm || "",
      descricaoItem: it.descricao.slice(0, 160),
      siglaUnidadeFornecimento: it.unidade,
      nomeUnidadeFornecimento: it.unidade,
      capacidadeUnidadeFornecimento: null,
      siglaUnidadeMedida: "",
      quantidade: it.quantidade,
      precoUnitario: Number(preco.toFixed(2)),
      niFornecedor: cnpj,
      nomeFornecedor: fornecedor.slice(0, 90),
      marca: link.slice(0, 120),
      codigoUasg: "",
      nomeUasg: link ? `URL: ${link.slice(0, 80)}` : "Pesquisa direta (Art. 5º, IV)",
      nomeOrgao: justificativaEscolha ? `Justificativa (Art. 3º VIII): ${justificativaEscolha}` : "",
      municipio: "",
      estado: "",
      esfera: "",
      percentualMaiorDesconto: 0,
      fonte,
      origem: "manual",
      justificativaEscolha,
      linkReferencia: link,
      incluido: true,
      motivoDescarte: ""
    });

    it.erro_consulta = "";
    this._estado.itemExpandidoIdx = itemIdx;
    this.fecharModalCotacaoManual();
    this.renderizarModal();
    if (typeof mostrarToast === "function") {
      mostrarToast("✓ Cotação complementar adicionada ao item!", "success");
    }
  },

  removerCotacaoManual(itemIdx, amostraIdx) {
    const it = this._estado.itens[itemIdx];
    if (!it || !Array.isArray(it.amostras) || !it.amostras[amostraIdx]) return;
    if (it.amostras[amostraIdx].origem !== "manual") return;
    it.amostras.splice(amostraIdx, 1);
    this.renderizarModal();
  },

  _construirPayloadPersistencia(statusFinal = "Concluída") {
    this._sincronizarFiltrosDoDom();
    const d = this._estado.demanda;
    const sessao = typeof authService !== "undefined" ? authService.obterSessao() : null;

    let totalSolicitante = 0;
    let totalPesquisado = 0;

    const itensCompactos = this._estado.itens.map(it => {
      const av = this.avaliarConformidadeItem(it);
      totalSolicitante += it.quantidade * Number(it.valor_solicitante || 0);
      totalPesquisado += it.quantidade * av.valorAdotado;

      return {
        indice: it.indice,
        codigo_original: it.codigo_original,
        codigo_pesquisa: it.codigo_pesquisa,
        tipo_item: it.tipo_item,
        codigo_pdm: it.codigo_pdm,
        nome_pdm: it.nome_pdm,
        descricao: it.descricao,
        unidade: it.unidade,
        quantidade: it.quantidade,
        valor_solicitante: Number(it.valor_solicitante || 0),
        metodo: it.metodo || this._estado.parametros.metodoPadrao,
        consultado_em: it.consultado_em,
        total_registros_api: Number(it.total_registros_api || 0),
        erro_consulta: it.erro_consulta || "",
        amostras: (Array.isArray(it.amostras) ? it.amostras : []).slice(0, this.MAX_AMOSTRAS_POR_ITEM)
      };
    });

    const payload = {
      demanda_id: Number(d.id),
      responsavel_nome: (sessao && sessao.nome) || "Administrador",
      responsavel_email: (sessao && sessao.email) || "secretaria.iad@ufjf.br",
      responsavel_siape: (sessao && sessao.siape) || "",
      demanda_snapshot_hash: this.calcularSnapshotHash(d),
      parametros: this._estado.parametros,
      metodo_padrao: this._estado.parametros.metodoPadrao || "media",
      itens_pesquisa: itensCompactos,
      total_estimado_solicitante: Number(totalSolicitante.toFixed(2)),
      total_pesquisa_mercado: Number(totalPesquisado.toFixed(2)),
      observacoes_metodologia: this._estado.observacoesMetodologia || "",
      status_pesquisa: statusFinal,
      updated_at: new Date().toISOString()
    };

    if (this._estado.pesquisaId && !isNaN(Number(this._estado.pesquisaId))) {
      payload.id = Number(this._estado.pesquisaId);
    }

    return payload;
  },

  _salvarNoLocalStorage(payload) {
    try {
      const mapa = JSON.parse(localStorage.getItem(this.LOCAL_KEY) || "{}");
      mapa[String(payload.demanda_id)] = payload;
      localStorage.setItem(this.LOCAL_KEY, JSON.stringify(mapa));
    } catch (e) {
      console.warn("Aviso ao salvar pesquisa no localStorage:", e);
    }
  },

  async carregarPesquisaSalva(demandaId) {
    if (!this._isAdmin() || !demandaId) return null;

    const supUrl = (typeof window !== "undefined" && window.SUPABASE_URL) || "https://ctjntgierhsjxuwkiyzz.supabase.co";
    const supKey = (typeof window !== "undefined" && window.SUPABASE_KEY) || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImN0am50Z2llcmhzanh1d2tpeXp6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjkwNDA3NzQsImV4cCI6MjA4NDYxNjc3NH0.NnEUMEQkhJXV2816-h2k1ElhjmkSWJ-mYfnu_hs8CL8";

    try {
      const resp = await fetch(`${supUrl}/rest/v1/${this.TABELA}?demanda_id=eq.${encodeURIComponent(demandaId)}&order=updated_at.desc&limit=1`, {
        headers: {
          "apikey": supKey,
          "Authorization": `Bearer ${supKey}`
        }
      });

      if (resp.ok) {
        const dados = await resp.json();
        if (Array.isArray(dados) && dados.length > 0) {
          this._salvarNoLocalStorage(dados[0]);
          return dados[0];
        }
      } else {
        const errTxt = await resp.text().catch(() => "");
        if (resp.status === 404 || errTxt.includes("PGRST205")) {
          this._estado.tabelaSupabaseAusente = true;
        }
      }
    } catch (e) {
      console.warn("Falha ao buscar pesquisa de mercado no Supabase:", e);
    }

    try {
      const mapa = JSON.parse(localStorage.getItem(this.LOCAL_KEY) || "{}");
      return mapa[String(demandaId)] || null;
    } catch (e) {
      return null;
    }
  },

  /**
   * Salva usando GET + POST ?on_conflict=id (ZERO HTTP PATCH).
   */
  async salvarPesquisa(statusFinal = "Concluída") {
    if (!this._isAdmin() || !this._estado.demanda) return false;

    const payload = this._construirPayloadPersistencia(statusFinal);
    const supUrl = (typeof window !== "undefined" && window.SUPABASE_URL) || "https://ctjntgierhsjxuwkiyzz.supabase.co";
    const supKey = (typeof window !== "undefined" && window.SUPABASE_KEY) || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImN0am50Z2llcmhzanh1d2tpeXp6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjkwNDA3NzQsImV4cCI6MjA4NDYxNjc3NH0.NnEUMEQkhJXV2816-h2k1ElhjmkSWJ-mYfnu_hs8CL8";

    let salvouNuvem = false;
    try {
      const urlPost = payload.id
        ? `${supUrl}/rest/v1/${this.TABELA}?on_conflict=id`
        : `${supUrl}/rest/v1/${this.TABELA}`;

      const resp = await fetch(urlPost, {
        method: "POST",
        headers: {
          "apikey": supKey,
          "Authorization": `Bearer ${supKey}`,
          "Content-Type": "application/json",
          "Prefer": "resolution=merge-duplicates,return=representation"
        },
        body: JSON.stringify([payload])
      });

      const txt = await resp.text();
      if (resp.ok) {
        salvouNuvem = true;
        this._estado.tabelaSupabaseAusente = false;
        this._estado.statusPesquisa = statusFinal;
        this._estado.snapshotDivergente = false;
        if (txt) {
          const parsed = JSON.parse(txt);
          if (Array.isArray(parsed) && parsed.length > 0 && parsed[0].id) {
            payload.id = parsed[0].id;
            this._estado.pesquisaId = parsed[0].id;
          }
        }
      } else if (resp.status === 404 || txt.includes("PGRST205")) {
        this._estado.tabelaSupabaseAusente = true;
      } else {
        console.warn("POST em pesquisas_mercado_dfd retornou:", resp.status, txt);
      }
    } catch (e) {
      console.warn("Falha de rede ao salvar pesquisa no Supabase:", e);
    }

    this._salvarNoLocalStorage(payload);
    this.renderizarModal();

    if (typeof mostrarToast === "function") {
      if (salvouNuvem) {
        mostrarToast(`✓ Pesquisa de mercado da Demanda #${payload.demanda_id} salva na nuvem!`, "success");
      } else if (this._estado.tabelaSupabaseAusente) {
        mostrarToast("Pesquisa salva localmente. Execute o script criar_tabela_pesquisas_mercado_dfd.sql no Supabase para compartilhar entre administradores.", "warning");
      } else {
        mostrarToast("Pesquisa salva localmente neste navegador (Supabase indisponível).", "warning");
      }
    }
    return true;
  },

  _atualizarProgresso(msg, percentual) {
    const box = document.getElementById("pmProgressoBox");
    const txt = document.getElementById("pmProgressoTexto");
    const bar = document.getElementById("pmProgressoBarra");
    if (box) box.style.display = "block";
    if (txt) txt.textContent = msg;
    if (bar) bar.style.width = `${Math.max(5, Math.min(100, Number(percentual || 0)))}%`;
  },

  renderizarModal() {
    const container = document.getElementById("conteudoModalPesquisaMercado");
    if (!container || !this._estado.demanda) return;

    const d = this._estado.demanda;
    const p = this._estado.parametros;
    let totalSolicitante = 0;
    let totalPesquisado = 0;
    let itensComAlertaPar6 = 0;
    let itensComMenos3 = 0;

    const linhasHtml = this._estado.itens.map((it, idx) => {
      const av = this.avaliarConformidadeItem(it);
      const subSolicitante = it.quantidade * Number(it.valor_solicitante || 0);
      const subPesquisado = it.quantidade * av.valorAdotado;
      totalSolicitante += subSolicitante;
      totalPesquisado += subPesquisado;
      if (av.alertaArt6Par6) itensComAlertaPar6++;
      if (av.alertaMenosDe3 && it.consultado_em) itensComMenos3++;

      const expandido = this._estado.itemExpandidoIdx === idx;
      const amostras = Array.isArray(it.amostras) ? it.amostras : [];

      const badges = [];
      if (av.semCodigoCatalogo) {
        badges.push(`<span class="pm-badge pm-badge-warn">Sem código CATMAT/CATSER</span>`);
      } else if (it.erro_consulta) {
        badges.push(`<span class="pm-badge pm-badge-danger" title="${this._escapeHtml(it.erro_consulta)}">Erro na consulta: ${this._escapeHtml(it.erro_consulta.slice(0, 65))}</span>`);
      }
      if (av.alertaArt6Par6) {
        badges.push(`<span class="pm-badge pm-badge-danger" title="IN 65/2021 Art. 6º § 6º: Em pesquisa exclusiva no Painel de Preços, o valor não pode superar a mediana.">Art. 6º § 6º: Média &gt; Mediana</span>`);
      }
      if (av.alertaCvAlto) {
        badges.push(`<span class="pm-badge pm-badge-warn" title="IN 65/2021 Art. 6º § 4º: Coeficiente de variação acima de 25%.">CV ${av.stats.cvPercent}% &gt; 25%</span>`);
      }
      if (it.consultado_em && av.alertaMenosDe3) {
        badges.push(`<span class="pm-badge pm-badge-warn" title="IN 65/2021 Art. 6º § 5º: Menos de 3 preços válidos exigem justificativa.">N=${av.stats.n} (&lt;3)</span>`);
      }
      if (!av.alertaArt6Par6 && !av.alertaCvAlto && !av.alertaMenosDe3 && av.stats.n >= 3) {
        badges.push(`<span class="pm-badge pm-badge-ok">Conforme IN 65/2021</span>`);
      }

      const drawerHtml = expandido ? `
        <tr>
          <td colspan="10" style="background: #f8fafc; padding: 1rem; border-bottom: 2px solid #cbd5e1;">
            <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 0.75rem;">
              <div>
                <strong style="color: #1e3a8a;">Amostras Coletadas — Item #${idx + 1} (${this._escapeHtml(it.descricao)})</strong>
                <div style="font-size: 0.78rem; color: #475569; margin-top: 2px;">
                  Código consultado: <strong>${this._escapeHtml(it.codigo_pesquisa || "Não definido")}</strong>
                  ${it.codigo_pdm ? ` &bull; PDM: <strong>${this._escapeHtml(it.codigo_pdm)}</strong> (${this._escapeHtml(it.nome_pdm)})` : ""}
                  ${it.total_registros_api ? ` &bull; Total na API: <strong>${it.total_registros_api}</strong>` : ""}
                </div>
              </div>
              <div style="display: flex; gap: 0.4rem; flex-wrap: wrap;">
                <button type="button" class="btn btn-outline" style="padding: 0.3rem 0.6rem; font-size: 0.75rem;" onclick="pesquisaMercadoService.consultarItemUnico(${idx})">
                  Atualizar Item
                </button>
                <button type="button" class="btn btn-outline" style="padding: 0.3rem 0.6rem; font-size: 0.75rem;" onclick="pesquisaMercadoService.abrirModalBuscaCatalogo(${idx})">
                  Buscar Código CATMAT/CATSER
                </button>
                ${it.tipo_item !== "servico" ? `
                  <button type="button" class="btn btn-outline" style="padding: 0.3rem 0.6rem; font-size: 0.75rem; color: #4338ca; border-color: #c7d2fe;" onclick="pesquisaMercadoService.ampliarPorPdm(${idx})">
                    Ampliar por PDM
                  </button>
                ` : ""}
                <button type="button" class="btn btn-success" style="padding: 0.3rem 0.6rem; font-size: 0.75rem; background: #059669; border-color: #059669;" onclick="pesquisaMercadoService.abrirModalCotacaoManual(${idx})">
                  + Cotação Manual (Inciso III/IV)
                </button>
                ${av.alertaArt6Par6 ? `
                  <button type="button" class="btn btn-primary" style="padding: 0.3rem 0.6rem; font-size: 0.75rem; background: #dc2626; border-color: #dc2626;" onclick="pesquisaMercadoService.alterarMetodoItem(${idx}, 'mediana')">
                    Usar Mediana (Art. 6º § 6º)
                  </button>
                ` : ""}
              </div>
            </div>

            ${it.erro_consulta ? `
              <div style="background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; padding: 0.55rem 0.75rem; border-radius: 6px; font-size: 0.8rem; margin-bottom: 0.75rem;">
                ${this._escapeHtml(it.erro_consulta)}
              </div>
            ` : ""}

            ${amostras.length === 0 ? `
              <div style="text-align: center; padding: 1.5rem; color: #64748b; background: white; border: 1px dashed #cbd5e1; border-radius: 6px; font-size: 0.85rem;">
                Nenhuma amostra carregada ainda para este item. Clique em <strong>Consultar Painel de Preços</strong>, amplie por PDM ou adicione cotações manuais.
              </div>
            ` : `
              <div style="overflow-x: auto; background: white; border: 1px solid #e2e8f0; border-radius: 6px;">
                <table class="items-table" style="font-size: 0.76rem;">
                  <thead>
                    <tr>
                      <th style="width: 36px; text-align: center;">Usar</th>
                      <th>Fonte / Órgão / UASG</th>
                      <th>Compra / Modalidade</th>
                      <th>Datas (Compra / Res.)</th>
                      <th>Fornecedor / Marca</th>
                      <th>Unid. / Capacidade</th>
                      <th style="text-align: right;">Qtd</th>
                      <th style="text-align: right;">Preço Unit.</th>
                      <th>Critério / Motivo de Descarte (Art. 6º § 3º)</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${amostras.map((am, aIdx) => `
                      <tr style="${am.incluido ? "" : "opacity: 0.65; background: #fef2f2;"}">
                        <td style="text-align: center;">
                          <input type="checkbox" ${am.incluido ? "checked" : ""} onchange="pesquisaMercadoService.alternarAmostra(${idx}, ${aIdx}, this.checked)">
                          ${am.origem === "manual" ? `
                            <div><button type="button" onclick="pesquisaMercadoService.removerCotacaoManual(${idx}, ${aIdx})" style="background:none; border:none; color:#dc2626; cursor:pointer; font-size:0.7rem;" title="Remover cotação manual">remover</button></div>
                          ` : ""}
                        </td>
                        <td>
                          <div style="font-weight: 600; color: #1e293b;">${this._escapeHtml(am.nomeOrgao || am.nomeUasg || am.fonte)}</div>
                          <div style="color: #64748b; font-size: 0.7rem;">
                            ${this._escapeHtml(am.fonte)}
                            ${am.codigoUasg ? ` &bull; UASG ${this._escapeHtml(am.codigoUasg)}` : ""}
                            ${am.municipio || am.estado ? ` &bull; ${this._escapeHtml(am.municipio)}${am.estado ? "/" + this._escapeHtml(am.estado) : ""}` : ""}
                          </div>
                        </td>
                        <td>
                          <div>${this._escapeHtml(am.modalidadeNome || "-")} ${am.forma ? `(${this._escapeHtml(am.forma)})` : ""}</div>
                          <div style="color: #64748b; font-size: 0.7rem;">${this._escapeHtml(am.idCompra || "-")}</div>
                        </td>
                        <td>
                          <div>C: ${this._formatarDataBr(am.dataCompra)}</div>
                          <div style="color: #64748b; font-size: 0.7rem;">R: ${this._formatarDataBr(am.dataResultado)}</div>
                        </td>
                        <td>
                          <div>${this._escapeHtml(am.nomeFornecedor || "-")}</div>
                          <div style="color: #64748b; font-size: 0.7rem;">
                            ${am.niFornecedor ? `${this._escapeHtml(am.niFornecedor)}` : ""}
                            ${am.marca ? ` &bull; Marca: ${this._escapeHtml(am.marca)}` : ""}
                          </div>
                        </td>
                        <td><strong>${this._escapeHtml(this._formatarUnidadeCapacidade(am))}</strong></td>
                        <td style="text-align: right;">${am.quantidade || "-"}</td>
                        <td style="text-align: right; font-weight: 700; color: #1e3a8a;">${this._formatarMoeda(am.precoUnitario)}</td>
                        <td>
                          ${am.incluido
                            ? `<span style="color: #15803d; font-weight: 600;">Incluído na estatística</span>`
                            : `<input type="text" class="form-control" style="padding: 0.25rem 0.45rem; font-size: 0.74rem;" value="${this._escapeHtml(am.motivoDescarte || "")}" placeholder="Justificativa do descarte..." onchange="pesquisaMercadoService.alterarMotivoDescarte(${idx}, ${aIdx}, this.value)">`
                          }
                        </td>
                      </tr>
                    `).join("")}
                  </tbody>
                </table>
              </div>
            `}
          </td>
        </tr>
      ` : "";

      return `
        <tr>
          <td style="text-align: center; font-weight: 700;">${idx + 1}</td>
          <td>
            <div style="font-weight: 600; color: #0f172a;">${this._escapeHtml(it.descricao)}</div>
            <div style="font-size: 0.72rem; color: #64748b;">
              Cód. Demanda: <strong>${this._escapeHtml(it.codigo_original || "-")}</strong>
              ${it.codigo_pesquisa && it.codigo_pesquisa !== it.codigo_original ? ` &rarr; Pesquisa: <strong>${this._escapeHtml(it.codigo_pesquisa)}</strong>` : ""}
              &bull; ${this._escapeHtml(it.unidade)} &bull; Qtd: <strong>${it.quantidade}</strong>
            </div>
            <div style="margin-top: 4px; display: flex; gap: 4px; flex-wrap: wrap;">${badges.join("")}</div>
          </td>
          <td style="text-align: right; color: #64748b;">${this._formatarMoeda(it.valor_solicitante)}</td>
          <td style="text-align: center; font-weight: 700;">${av.stats.n}</td>
          <td style="text-align: right;">${av.stats.n > 0 ? this._formatarMoeda(av.stats.media) : "-"}</td>
          <td style="text-align: right;">${av.stats.n > 0 ? this._formatarMoeda(av.stats.mediana) : "-"}</td>
          <td style="text-align: right;">${av.stats.n > 0 ? this._formatarMoeda(av.stats.menor) : "-"}</td>
          <td style="text-align: center;">${av.stats.n >= 2 ? `${av.stats.cvPercent}%` : "-"}</td>
          <td>
            <select class="form-control" style="padding: 0.28rem 0.4rem; font-size: 0.76rem; min-width: 96px;" onchange="pesquisaMercadoService.alterarMetodoItem(${idx}, this.value)">
              <option value="media" ${av.metodo === "media" ? "selected" : ""}>Média</option>
              <option value="mediana" ${av.metodo === "mediana" ? "selected" : ""}>Mediana</option>
              <option value="menor" ${av.metodo === "menor" ? "selected" : ""}>Menor</option>
            </select>
            <div style="font-weight: 700; color: #1e3a8a; font-size: 0.82rem; margin-top: 3px; text-align: right;">
              ${av.valorAdotado > 0 ? this._formatarMoeda(av.valorAdotado) : "-"}
            </div>
          </td>
          <td style="text-align: right; white-space: nowrap;">
            <div style="font-weight: 700; color: #047857;">${subPesquisado > 0 ? this._formatarMoeda(subPesquisado) : "-"}</div>
            <button type="button" class="btn btn-outline" style="padding: 0.22rem 0.5rem; font-size: 0.72rem; margin-top: 4px;" onclick="pesquisaMercadoService.alternarExpandirItem(${idx})">
              ${expandido ? "Ocultar Amostras" : `Amostras (${amostras.length})`}
            </button>
          </td>
        </tr>
        ${drawerHtml}
      `;
    }).join("");

    const difPercent = totalSolicitante > 0
      ? (((totalPesquisado - totalSolicitante) / totalSolicitante) * 100).toFixed(1)
      : null;

    container.innerHTML = `
      <div style="display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 0.75rem; margin-bottom: 1rem; padding-bottom: 0.85rem; border-bottom: 1px solid #e2e8f0;">
        <div>
          <h3 style="color: #1e3a8a; margin-bottom: 2px;">Demanda nº #${this._escapeHtml(d.id)} &mdash; ${this._escapeHtml(d.nome_solicitante)}</h3>
          <div style="font-size: 0.82rem; color: #475569;">
            ${this._escapeHtml(d.setor_solicitante)} &bull; Categoria: <strong>${this._escapeHtml(d.categoria || "Consumo")}</strong> &bull;
            Status Pesquisa: <span class="badge ${this._estado.statusPesquisa === "Concluída" ? "badge-success" : "badge-warning"}">${this._escapeHtml(this._estado.statusPesquisa)}</span>
          </div>
        </div>
        <div style="font-size: 0.76rem; color: #64748b; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 0.45rem 0.75rem;">
          Base Legal: <strong>IN SEGES/ME nº 65/2021</strong> &bull; Fonte Primária: <strong>Painel de Preços / Compras.gov.br (Art. 5º, I)</strong>
        </div>
      </div>

      ${this._estado.snapshotDivergente ? `
        <div style="background: #fffbeb; border: 1px solid #fcd34d; color: #92400e; padding: 0.7rem 0.9rem; border-radius: 6px; font-size: 0.82rem; margin-bottom: 0.85rem;">
          <strong>Atenção:</strong> A demanda original foi editada após o salvamento desta pesquisa de mercado. Recomenda-se revisar ou atualizar a consulta.
        </div>
      ` : ""}

      ${this._estado.proxyDesatualizado ? `
        <div style="background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; padding: 0.7rem 0.9rem; border-radius: 6px; font-size: 0.82rem; margin-bottom: 0.85rem;">
          <strong>Google Apps Script desatualizado:</strong> Copie o novo código de <code>google_apps_script_suprimentos.js</code> para o projeto em <code>script.google.com</code>, execute <code>testarPesquisaPreco()</code> e publique uma <strong>Nova versão</strong>.
        </div>
      ` : ""}

      ${this._estado.tabelaSupabaseAusente ? `
        <div style="background: #fffbeb; border: 1px solid #fde68a; color: #92400e; padding: 0.65rem 0.9rem; border-radius: 6px; font-size: 0.8rem; margin-bottom: 0.85rem;">
          <strong>Modo local ativo:</strong> A tabela <code>pesquisas_mercado_dfd</code> ainda não foi criada no Supabase. Execute o arquivo <code>criar_tabela_pesquisas_mercado_dfd.sql</code> no SQL Editor do Supabase para compartilhar as pesquisas entre administradores.
        </div>
      ` : ""}

      <div class="pm-filtros-bar">
        <div class="pm-filtro-item">
          <label>Período (Art. 5º, I)</label>
          <select id="pmFiltroMeses" class="form-control" onchange="pesquisaMercadoService.onAlterarPeriodoMeses()">
            <option value="12" ${Number(p.meses) === 12 ? "selected" : ""}>Últimos 12 meses (Padrão IN)</option>
            <option value="6" ${Number(p.meses) === 6 ? "selected" : ""}>Últimos 6 meses</option>
            <option value="0" ${Number(p.meses) === 0 ? "selected" : ""}>Personalizado</option>
          </select>
        </div>
        <div class="pm-filtro-item">
          <label>Data Início</label>
          <input type="date" id="pmFiltroDataInicio" class="form-control" value="${this._escapeHtml(p.dataInicio)}">
        </div>
        <div class="pm-filtro-item">
          <label>Data Fim</label>
          <input type="date" id="pmFiltroDataFim" class="form-control" value="${this._escapeHtml(p.dataFim)}">
        </div>
        <div class="pm-filtro-item">
          <label>UF</label>
          <select id="pmFiltroUf" class="form-control">
            ${this.UFS.map(uf => `<option value="${uf}" ${p.estado === uf ? "selected" : ""}>${uf || "Todo o Brasil"}</option>`).join("")}
          </select>
        </div>
        <div class="pm-filtro-item">
          <label>Esfera</label>
          <select id="pmFiltroEsfera" class="form-control">
            <option value="" ${p.esfera === "" ? "selected" : ""}>Todas</option>
            <option value="F" ${p.esfera === "F" ? "selected" : ""}>Federal (F)</option>
            <option value="E" ${p.esfera === "E" ? "selected" : ""}>Estadual (E)</option>
            <option value="M" ${p.esfera === "M" ? "selected" : ""}>Municipal (M)</option>
          </select>
        </div>
        <div class="pm-filtro-item">
          <label>Modalidade</label>
          <select id="pmFiltroModalidade" class="form-control">
            <option value="" ${p.modalidade === "" ? "selected" : ""}>Todas</option>
            <option value="5" ${p.modalidade === "5" ? "selected" : ""}>Pregão (5)</option>
            <option value="6" ${p.modalidade === "6" ? "selected" : ""}>Dispensa (6)</option>
            <option value="7" ${p.modalidade === "7" ? "selected" : ""}>Inexigibilidade (7)</option>
          </select>
        </div>
        <div class="pm-filtro-item">
          <label>Saneamento Outliers (Art. 6º)</label>
          <select id="pmFiltroOutlier" class="form-control" onchange="pesquisaMercadoService.onAlterarRegraOutlier()">
            <option value="nenhum" ${p.regraOutlier === "nenhum" ? "selected" : ""}>Manual + Unidade</option>
            <option value="iqr" ${p.regraOutlier === "iqr" ? "selected" : ""}>Automático (IQR)</option>
            <option value="mediana50" ${p.regraOutlier === "mediana50" ? "selected" : ""}>Automático (±50% Mediana)</option>
          </select>
        </div>
        <div class="pm-filtro-item">
          <label>Método Padrão</label>
          <select id="pmFiltroMetodoPadrao" class="form-control" onchange="pesquisaMercadoService.onAlterarMetodoPadrao()">
            <option value="media" ${p.metodoPadrao === "media" ? "selected" : ""}>Preço Médio</option>
            <option value="mediana" ${p.metodoPadrao === "mediana" ? "selected" : ""}>Mediana</option>
            <option value="menor" ${p.metodoPadrao === "menor" ? "selected" : ""}>Menor Preço</option>
          </select>
        </div>
        <div class="pm-filtro-item" style="justify-content: flex-end;">
          <button type="button" class="btn btn-primary" ${this._estado.consultando ? "disabled" : ""} onclick="pesquisaMercadoService.executarPesquisaCompleta()" style="width: 100%;">
            <i data-lucide="search" style="width: 15px; height: 15px;"></i>
            ${this._estado.consultando ? "Consultando..." : "Consultar Painel de Preços"}
          </button>
        </div>
      </div>

      <div id="pmProgressoBox" style="display: ${this._estado.consultando ? "block" : "none"}; margin-bottom: 0.85rem;">
        <div id="pmProgressoTexto" style="font-size: 0.8rem; color: #1e3a8a; font-weight: 600; margin-bottom: 4px;">Iniciando consulta...</div>
        <div style="height: 7px; background: #e2e8f0; border-radius: 4px; overflow: hidden;">
          <div id="pmProgressoBarra" style="height: 100%; width: 15%; background: #2563eb; transition: width 0.25s;"></div>
        </div>
      </div>

      ${this._estado.ultimoErroGeral ? `
        <div style="background: #fef2f2; border: 1px solid #fca5a5; border-left: 4px solid #dc2626; color: #991b1b; padding: 0.75rem 0.95rem; border-radius: 6px; font-size: 0.82rem; margin-bottom: 0.85rem;">
          <strong>Falha ao consultar o Painel de Preços:</strong> ${this._escapeHtml(this._estado.ultimoErroGeral)}<br>
          <span style="font-size: 0.76rem; color: #7f1d1d;">Dica: caso esteja na rede institucional ou com bloqueador de anúncios/extensão bloqueando <code>script.google.com</code>, verifique o console (F12) ou tente novamente.</span>
        </div>
      ` : ""}

      ${this._estado.itens.every(it => !it.consultado_em) && !this._estado.consultando ? `
        <div style="background: #eff6ff; border: 1px solid #bfdbfe; color: #1e40af; padding: 0.65rem 0.9rem; border-radius: 6px; font-size: 0.82rem; margin-bottom: 0.85rem;">
          Clique no botão azul <strong>Consultar Painel de Preços</strong> acima para buscar as contratações públicas de todos os itens desta demanda.
        </div>
      ` : ""}

      ${itensComAlertaPar6 > 0 ? `
        <div style="background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; padding: 0.65rem 0.9rem; border-radius: 6px; font-size: 0.8rem; margin-bottom: 0.85rem;">
          <strong>Alerta IN SEGES/ME nº 65/2021 (Art. 6º § 6º):</strong> ${itensComAlertaPar6} item(ns) com pesquisa exclusiva no Painel de Preços apresentam <strong>Média superior à Mediana</strong>. Pela norma, o valor estimado não pode ultrapassar a mediana — clique em <em>Amostras → Usar Mediana</em> ou altere o Método Padrão para Mediana.
        </div>
      ` : ""}

      <div class="items-table-wrapper" style="margin-top: 0;">
        <table class="items-table" style="font-size: 0.8rem;">
          <thead>
            <tr>
              <th style="width: 36px; text-align: center;">#</th>
              <th>Material / Serviço</th>
              <th style="text-align: right;">Est. Solicitante</th>
              <th style="text-align: center;">N</th>
              <th style="text-align: right;">Média</th>
              <th style="text-align: right;">Mediana</th>
              <th style="text-align: right;">Menor</th>
              <th style="text-align: center;">CV%</th>
              <th>Método / Adotado</th>
              <th style="text-align: right;">Subtotal / Curadoria</th>
            </tr>
          </thead>
          <tbody>
            ${linhasHtml}
          </tbody>
        </table>
      </div>

      <div style="display: grid; grid-template-columns: 1.5fr 1fr; gap: 1rem; margin-top: 1rem; align-items: start;">
        <div class="form-group">
          <label for="pmObservacoesMetodologia">Justificativas Metodológicas e Análise Crítica (IN 65/2021 Art. 3º, VI; Art. 5º § 1º; Art. 6º § 5º)</label>
          <textarea id="pmObservacoesMetodologia" class="form-control" rows="3" placeholder="Registre aqui justificativas para eventual impossibilidade de uso dos incisos I/II (Art. 5º § 1º), adoção de menos de 3 preços (Art. 6º § 5º), análise da dispersão ou critérios específicos de saneamento (Art. 6º § 3º)...">${this._escapeHtml(this._estado.observacoesMetodologia)}</textarea>
        </div>
        <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 0.9rem 1.1rem;">
          <div style="display: flex; justify-content: space-between; font-size: 0.82rem; color: #475569; margin-bottom: 6px;">
            <span>Estimativa Inicial (Solicitante):</span>
            <strong>${this._formatarMoeda(totalSolicitante)}</strong>
          </div>
          <div style="display: flex; justify-content: space-between; font-size: 1rem; color: #1e3a8a; font-weight: 800; padding-top: 6px; border-top: 1px solid #e2e8f0;">
            <span>Total Pesquisa de Mercado:</span>
            <span>${this._formatarMoeda(totalPesquisado)}</span>
          </div>
          ${difPercent !== null && totalPesquisado > 0 ? `
            <div style="font-size: 0.75rem; color: #64748b; text-align: right; margin-top: 4px;">
              Variação sobre estimativa inicial: <strong>${Number(difPercent) > 0 ? "+" : ""}${difPercent}%</strong>
              ${itensComMenos3 > 0 ? ` &bull; ${itensComMenos3} item(ns) com N &lt; 3` : ""}
            </div>
          ` : ""}
        </div>
      </div>
    `;

    if (window.lucide && typeof window.lucide.createIcons === "function") {
      window.lucide.createIcons();
    }
  },

  gerarRelatorioPesquisaPDF() {
    if (!this._isAdmin() || !this._estado.demanda) return;
    this._sincronizarFiltrosDoDom();

    const d = this._estado.demanda;
    const p = this._estado.parametros;
    const sessao = typeof authService !== "undefined" ? authService.obterSessao() : null;
    const agenteNome = (sessao && sessao.nome) || "Administrador";
    const agenteSiape = (sessao && sessao.siape) || "-";
    const agenteEmail = (sessao && sessao.email) || "-";
    const esc = (v) => this._escapeHtml(v);

    const printWindow = window.open("", "_blank", "width=1100,height=850");
    if (!printWindow) {
      if (typeof mostrarToast === "function") {
        mostrarToast("Permita pop-ups no navegador para gerar o relatório PDF.", "error");
      }
      return;
    }

    let totalSolicitante = 0;
    let totalPesquisado = 0;
    const fontesUsadas = new Set(["Painel de Preços / Compras.gov.br (IN SEGES/ME nº 65/2021, Art. 5º, I)"]);
    const justificativasDescarte = [];
    const justificativasFornecedor = [];

    const resumoLinhas = this._estado.itens.map((it, idx) => {
      const av = this.avaliarConformidadeItem(it);
      const subSol = it.quantidade * Number(it.valor_solicitante || 0);
      const subPesq = it.quantidade * av.valorAdotado;
      totalSolicitante += subSol;
      totalPesquisado += subPesq;

      (it.amostras || []).forEach(am => {
        if (am.fonte) fontesUsadas.add(am.fonte);
        if (!am.incluido) {
          justificativasDescarte.push({
            item: `#${idx + 1} (${it.descricao})`,
            compra: am.idCompra || am.nomeFornecedor || "-",
            preco: this._formatarMoeda(am.precoUnitario),
            motivo: am.motivoDescarte || "Desconsiderado na análise crítica"
          });
        }
        if (am.incluido && am.origem === "manual" && am.justificativaEscolha) {
          justificativasFornecedor.push({
            item: `#${idx + 1} (${it.descricao})`,
            fornecedor: `${am.nomeFornecedor}${am.niFornecedor ? " (" + am.niFornecedor + ")" : ""}`,
            justificativa: am.justificativaEscolha
          });
        }
      });

      const metodoLabel = av.metodo === "mediana" ? "Mediana" : (av.metodo === "menor" ? "Menor Preço" : "Média");
      return `
        <tr>
          <td style="text-align: center;">${idx + 1}</td>
          <td>${esc(it.codigo_pesquisa || it.codigo_original || "-")}</td>
          <td>${esc(it.descricao)}</td>
          <td style="text-align: center;">${esc(it.unidade)}</td>
          <td style="text-align: center;">${it.quantidade}</td>
          <td style="text-align: center;">${av.stats.n}</td>
          <td style="text-align: right;">${av.stats.n > 0 ? this._formatarMoeda(av.stats.media) : "-"}</td>
          <td style="text-align: right;">${av.stats.n > 0 ? this._formatarMoeda(av.stats.mediana) : "-"}</td>
          <td style="text-align: right;">${av.stats.n > 0 ? this._formatarMoeda(av.stats.menor) : "-"}</td>
          <td style="text-align: center;">${av.stats.n >= 2 ? av.stats.cvPercent + "%" : "-"}</td>
          <td style="text-align: center;">${metodoLabel}</td>
          <td style="text-align: right; font-weight: 700;">${this._formatarMoeda(av.valorAdotado)}</td>
          <td style="text-align: right; font-weight: 700;">${this._formatarMoeda(subPesq)}</td>
        </tr>
      `;
    }).join("");

    const serieLinhas = [];
    this._estado.itens.forEach((it, idx) => {
      (it.amostras || []).forEach(am => {
        serieLinhas.push(`
          <tr style="${am.incluido ? "" : "background: #fef2f2; color: #7f1d1d;"}">
            <td style="text-align: center;">${idx + 1}</td>
            <td>${esc(am.fonte)}</td>
            <td>${esc(am.nomeOrgao || am.nomeUasg || "-")} ${am.estado ? "(" + esc(am.estado) + ")" : ""}</td>
            <td>${esc(am.idCompra || "-")} / ${esc(am.modalidadeNome || "-")}</td>
            <td>${this._formatarDataBr(am.dataCompra)} | ${this._formatarDataBr(am.dataResultado)}</td>
            <td>${esc(am.nomeFornecedor || "-")} ${am.niFornecedor ? "(" + esc(am.niFornecedor) + ")" : ""}</td>
            <td>${esc(this._formatarUnidadeCapacidade(am))}</td>
            <td style="text-align: right;">${this._formatarMoeda(am.precoUnitario)}</td>
            <td>${am.incluido ? "Incluído" : "Descartado: " + esc(am.motivoDescarte)}</td>
          </tr>
        `);
      });
    });

    const docHtml = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <title>Relatório de Pesquisa de Preços — Demanda #${esc(d.id)}</title>
  <style>
    @page { size: A4 landscape; margin: 12mm; }
    body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; font-size: 10.5px; line-height: 1.4; }
    .hdr { text-align: center; border-bottom: 2px solid #1e3a8a; padding-bottom: 8px; margin-bottom: 12px; }
    .hdr h1 { font-size: 14px; color: #1e3a8a; margin: 2px 0; }
    .hdr p { font-size: 10px; color: #475569; margin: 0; }
    h2 { font-size: 11px; color: #1e3a8a; background: #eff6ff; border-left: 3px solid #1e3a8a; padding: 4px 8px; margin: 12px 0 6px; text-transform: uppercase; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 10px; font-size: 9.5px; }
    th, td { border: 1px solid #cbd5e1; padding: 4px 5px; vertical-align: top; }
    th { background: #f1f5f9; font-weight: 700; text-align: left; }
    .box { border: 1px solid #cbd5e1; padding: 8px; border-radius: 4px; background: #fafafa; margin-bottom: 8px; }
    .sigs { display: grid; grid-template-columns: 1fr 1fr; gap: 36px; margin-top: 26px; }
    .sig { border-top: 1px solid #334155; padding-top: 5px; text-align: center; font-size: 10px; }
    @media print { .no-print { display: none !important; } }
  </style>
</head>
<body>
  <div class="no-print" style="margin-bottom: 10px; text-align: right;">
    <button onclick="window.print()" style="padding: 8px 14px; background: #1e3a8a; color: white; border: none; border-radius: 5px; cursor: pointer; font-weight: 700;">Imprimir / Salvar PDF</button>
  </div>

  <div class="hdr">
    <p>UNIVERSIDADE FEDERAL DE JUIZ DE FORA (UFJF) &bull; INSTITUTO DE ARTES E DESIGN (IAD)</p>
    <h1>RELATÓRIO E MAPA COMPARATIVO DE PESQUISA DE PREÇOS (IN SEGES/ME Nº 65/2021)</h1>
    <p>Documento de Pesquisa de Mercado vinculada à Demanda DFD nº #${esc(d.id)} &bull; Emitido em ${new Date().toLocaleDateString("pt-BR")} às ${new Date().toLocaleTimeString("pt-BR")}</p>
  </div>

  <h2>I. Descrição do Objeto e Identificação da Demanda (Art. 3º, I)</h2>
  <div class="box">
    <strong>Demanda nº:</strong> #${esc(d.id)} &bull; <strong>Setor Requisitante:</strong> ${esc(d.setor_solicitante)} &bull;
    <strong>Solicitante:</strong> ${esc(d.nome_solicitante)} (SIAPE ${esc(d.siape)}) &bull; <strong>Categoria:</strong> ${esc(d.categoria || "Consumo")}<br>
    <strong>Justificativa da Demanda:</strong> ${esc(d.justificativa || "-")}
  </div>

  <h2>II. Agente Responsável pela Pesquisa (Art. 3º, II)</h2>
  <div class="box">
    <strong>Nome:</strong> ${esc(agenteNome)} &bull; <strong>SIAPE:</strong> ${esc(agenteSiape)} &bull; <strong>E-mail:</strong> ${esc(agenteEmail)} &bull; <strong>Status:</strong> ${esc(this._estado.statusPesquisa)}
  </div>

  <h2>III. Caracterização das Fontes Consultadas e Parâmetros Aplicados (Art. 3º, III)</h2>
  <div class="box">
    <strong>Fontes utilizadas:</strong> ${Array.from(fontesUsadas).map(esc).join("; ")}<br>
    <strong>Filtros aplicados:</strong> Período ${this._formatarDataBr(p.dataInicio)} a ${this._formatarDataBr(p.dataFim)} &bull;
    UF: ${esc(p.estado || "Brasil")} &bull; Esfera: ${esc(p.esfera || "Todas")} &bull;
    Modalidade: ${esc(p.modalidade ? (this.MODALIDADES_MAP[p.modalidade] || p.modalidade) : "Todas")} &bull;
    Saneamento automático: ${esc(p.regraOutlier)}
  </div>

  <h2>V e VII. Método Estatístico Aplicado e Memória de Cálculo do Valor Estimado (Art. 3º, V e VII)</h2>
  <table>
    <thead>
      <tr>
        <th style="text-align: center;">#</th>
        <th>Cód. Catálogo</th>
        <th>Descrição do Item</th>
        <th style="text-align: center;">Unid.</th>
        <th style="text-align: center;">Qtd</th>
        <th style="text-align: center;">N</th>
        <th style="text-align: right;">Média</th>
        <th style="text-align: right;">Mediana</th>
        <th style="text-align: right;">Menor</th>
        <th style="text-align: center;">CV%</th>
        <th style="text-align: center;">Método</th>
        <th style="text-align: right;">Valor Unit. Adotado</th>
        <th style="text-align: right;">Total Pesquisado</th>
      </tr>
    </thead>
    <tbody>${resumoLinhas}</tbody>
    <tfoot>
      <tr>
        <th colspan="11" style="text-align: right;">TOTAL ESTIMADO DA PESQUISA DE MERCADO (Ref. inicial do solicitante: ${this._formatarMoeda(totalSolicitante)})</th>
        <th colspan="2" style="text-align: right; color: #1e3a8a; font-size: 11px;">${this._formatarMoeda(totalPesquisado)}</th>
      </tr>
    </tfoot>
  </table>

  <h2>IV. Série de Preços Coletados (Art. 3º, IV)</h2>
  <table>
    <thead>
      <tr>
        <th style="text-align: center;">Item</th>
        <th>Fonte (Inciso IN 65/2021)</th>
        <th>Órgão / UASG / UF</th>
        <th>Compra / Modalidade</th>
        <th>Data Compra | Resultado</th>
        <th>Fornecedor / CNPJ</th>
        <th>Unid. / Capacidade</th>
        <th style="text-align: right;">Preço Unit.</th>
        <th>Situação</th>
      </tr>
    </thead>
    <tbody>${serieLinhas.length > 0 ? serieLinhas.join("") : `<tr><td colspan="9" style="text-align: center;">Nenhuma amostra registrada.</td></tr>`}</tbody>
  </table>

  <h2>VI. Justificativas Metodológicas e Critérios de Desconsideração de Preços (Art. 3º, VI; Art. 5º § 1º; Art. 6º §§ 3º e 5º)</h2>
  <div class="box">
    <strong>Observações do Agente Responsável:</strong> ${esc(this._estado.observacoesMetodologia || "Pesquisa conduzida prioritariamente no Painel de Preços (Inciso I), aplicando análise crítica quanto à compatibilidade de unidade/embalagem e dispersão estatística conforme IN SEGES/ME nº 65/2021.")}
    ${justificativasDescarte.length > 0 ? `
      <div style="margin-top: 6px;"><strong>Registros desconsiderados (${justificativasDescarte.length}):</strong>
        <ul style="margin: 3px 0 0 18px;">
          ${justificativasDescarte.map(j => `<li>${esc(j.item)} — ${esc(j.compra)} (${esc(j.preco)}): ${esc(j.motivo)}</li>`).join("")}
        </ul>
      </div>
    ` : ""}
  </div>

  <h2>VIII. Justificativa da Escolha de Fornecedores (Art. 3º, VIII)</h2>
  <div class="box">
    ${justificativasFornecedor.length > 0
      ? `<ul style="margin: 0 0 0 18px;">${justificativasFornecedor.map(j => `<li><strong>${esc(j.item)}</strong> — ${esc(j.fornecedor)}: ${esc(j.justificativa)}</li>`).join("")}</ul>`
      : "Não aplicável — pesquisa composta exclusivamente por contratações públicas (Inciso I) e/ou mídia especializada (Inciso III), sem cotações diretas com fornecedores (Inciso IV)."
    }
  </div>

  <div class="sigs">
    <div class="sig">
      <strong>${esc(agenteNome)}</strong><br>
      Agente Responsável pela Pesquisa de Preços &bull; SIAPE ${esc(agenteSiape)}
    </div>
    <div class="sig">
      <strong>Autoridade Competente / Direção do IAD</strong><br>
      Aprovação (quando aplicável Art. 6º § 1º ou § 5º da IN 65/2021)
    </div>
  </div>
</body>
</html>`;

    printWindow.document.open();
    printWindow.document.write(docHtml);
    printWindow.document.close();
    printWindow.focus();
  },

  exportarPesquisaMercadoCSV() {
    if (!this._isAdmin() || !this._estado.demanda) return;
    this._sincronizarFiltrosDoDom();
    const d = this._estado.demanda;

    let csv = "\uFEFF";
    csv += "DEMANDA_ID;ITEM_NUM;CODIGO_CATALOGO;DESCRICAO;UNIDADE;QTD;EST_SOLICITANTE;N_VALIDOS;MEDIA;MEDIANA;MENOR;CV_PERCENT;METODO_ADOTADO;VALOR_UNIT_ADOTADO;TOTAL_PESQUISADO;ALERTA_IN65\n";

    this._estado.itens.forEach((it, idx) => {
      const av = this.avaliarConformidadeItem(it);
      const subPesq = it.quantidade * av.valorAdotado;
      const alertas = [];
      if (av.alertaArt6Par6) alertas.push("Art. 6o par. 6o (Media > Mediana)");
      if (av.alertaCvAlto) alertas.push("Art. 6o par. 4o (CV > 25%)");
      if (av.alertaMenosDe3) alertas.push("Art. 6o par. 5o (N < 3)");

      const linha = [
        `"${d.id}"`,
        `"${idx + 1}"`,
        `"${(it.codigo_pesquisa || it.codigo_original || "").replace(/"/g, '""')}"`,
        `"${(it.descricao || "").replace(/"/g, '""')}"`,
        `"${(it.unidade || "").replace(/"/g, '""')}"`,
        `"${it.quantidade}"`,
        `"${Number(it.valor_solicitante || 0).toFixed(2)}"`,
        `"${av.stats.n}"`,
        `"${av.stats.media.toFixed(2)}"`,
        `"${av.stats.mediana.toFixed(2)}"`,
        `"${av.stats.menor.toFixed(2)}"`,
        `"${av.stats.cvPercent.toFixed(1)}"`,
        `"${av.metodo}"`,
        `"${av.valorAdotado.toFixed(2)}"`,
        `"${subPesq.toFixed(2)}"`,
        `"${alertas.join(" | ").replace(/"/g, '""')}"`
      ].join(";");
      csv += linha + "\n";
    });

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `pesquisa_mercado_demanda_${d.id}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }
};

if (typeof window !== "undefined") {
  window.pesquisaMercadoService = pesquisaMercadoService;
}
