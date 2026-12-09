/**
 * pesquisa-mercado.js - Pesquisa de Mercado (Painel de Preços / IN SEGES/ME nº 65/2021)
 * Sistema de Demandas de Licitação (DFD) — Instituto de Artes e Design / UFJF
 * Acesso RESTRITO a Administradores. Não altera dados da demanda do solicitante.
 */

const pesquisaMercadoService = {
  TABELA: "pesquisas_mercado_dfd",
  LOCAL_KEY: "pesquisas_mercado_dfd_local_v1",
  MAX_AMOSTRAS_POR_ITEM: 200,

  _ordenarAmostrasPorDataCompraDesc(lista) {
    return (Array.isArray(lista) ? [...lista] : []).sort((a, b) => {
      const da = String((a && (a.dataCompra || a.dataResultado)) || "").slice(0, 10);
      const db = String((b && (b.dataCompra || b.dataResultado)) || "").slice(0, 10);
      const cmpData = db.localeCompare(da);
      if (cmpData !== 0) return cmpData;
      const ra = String((a && a.dataResultado) || "").slice(0, 10);
      const rb = String((b && b.dataResultado) || "").slice(0, 10);
      const cmpRes = rb.localeCompare(ra);
      if (cmpRes !== 0) return cmpRes;
      return String((b && b.idCompra) || "").localeCompare(String((a && a.idCompra) || ""));
    });
  },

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
    itensIgnoradosSemCatmat: [],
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
      metodoPadrao: "media",
      numeroPesquisa: "",
      uasg: "153061",
      tituloPesquisa: ""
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

  _formatarMoeda4(v) {
    return (Number(v) || 0).toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL",
      minimumFractionDigits: 4,
      maximumFractionDigits: 4
    });
  },

  _formatarNumero4(v) {
    return (Number(v) || 0).toLocaleString("pt-BR", {
      minimumFractionDigits: 4,
      maximumFractionDigits: 4
    });
  },

  _formatarDataHoraEmissao(date = new Date()) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  },

  _extrairIncisoRomano(amostra) {
    const fonte = String((amostra && amostra.fonte) || "");
    const m = fonte.match(/Inciso\s+(I{1,3}|IV)\b/i);
    if (m) return m[1].toUpperCase();
    return amostra && amostra.origem === "manual" ? "IV" : "I";
  },

  _formatarUnidadeExtenso(siglaOuNome) {
    const raw = String(siglaOuNome || "").trim();
    if (!raw) return "-";
    const chave = raw
      .toUpperCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
    const mapa = {
      "UN": "Unidade",
      "UND": "Unidade",
      "UNID": "Unidade",
      "UNIDADE": "Unidade",
      "CX": "Caixa",
      "CAIXA": "Caixa",
      "PCT": "Pacote",
      "PACOTE": "Pacote",
      "M3": "Metro Cúbico",
      "M³": "Metro Cúbico",
      "METRO CUBICO": "Metro Cúbico",
      "M2": "Metro Quadrado",
      "M²": "Metro Quadrado",
      "METRO QUADRADO": "Metro Quadrado",
      "M": "Metro",
      "METRO": "Metro",
      "KG": "Quilograma",
      "QUILOGRAMA": "Quilograma",
      "G": "Grama",
      "GRAMA": "Grama",
      "L": "Litro",
      "LITRO": "Litro",
      "ML": "Mililitro",
      "MILILITRO": "Mililitro",
      "LT": "Lata",
      "LATA": "Lata",
      "FR": "Frasco",
      "FRASCO": "Frasco",
      "GL": "Galão",
      "GALAO": "Galão",
      "PT": "Pote",
      "POTE": "Pote",
      "RO": "Rolo",
      "RL": "Rolo",
      "ROLO": "Rolo",
      "JG": "Jogo",
      "JOGO": "Jogo",
      "KIT": "Kit",
      "PAR": "Par",
      "TB": "Tubo",
      "TUBO": "Tubo",
      "BL": "Bloco",
      "BLOCO": "Bloco",
      "FD": "Fardo",
      "FARDO": "Fardo",
      "BOB": "Bobina",
      "BOBINA": "Bobina",
      "RESMA": "Resma"
    };
    return mapa[chave] || raw;
  },

  _formatarNomeOrgaoRelatorio(amostra) {
    if (!amostra) return "-";
    if (amostra.origem === "manual") {
      const forn = String(amostra.nomeFornecedor || "Fornecedor").trim();
      const cnpj = amostra.niFornecedor ? ` (${String(amostra.niFornecedor).trim()})` : "";
      const tipoFonte = String(amostra.fonte || "").includes("Inciso III")
        ? "Mídia Especializada"
        : "Cotação Direta";
      return `${forn}${cnpj} - ${tipoFonte}`;
    }
    const nome = String(amostra.nomeOrgao || amostra.nomeUasg || "ÓRGÃO PÚBLICO").trim();
    if (/Compras\.gov\.br$/i.test(nome)) return nome;
    return `${nome} - Compras.gov.br`;
  },

  _resolverTituloPadrao(d, itens) {
    const p = this._estado.parametros || {};
    if (p.tituloPesquisa && String(p.tituloPesquisa).trim()) {
      return String(p.tituloPesquisa).trim();
    }
    const lista = Array.isArray(itens) ? itens : [];
    if (lista.length === 1 && lista[0].descricao) {
      const principal = String(lista[0].descricao).split(/[,:]/)[0].trim();
      return principal.slice(0, 80);
    }
    const cat = (d && d.categoria) || "Materiais";
    const setor = (d && d.setor_solicitante) || (d && d.id ? `Demanda #${d.id}` : "Demanda");
    return `${cat} — ${setor}`;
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
    const catDemanda = String(demanda.categoria || "");
    const base = {
      id: demanda.id || null,
      categoria: catDemanda,
      itens: (Array.isArray(demanda.itens) ? demanda.itens : [])
        .filter(it => this._itemTemCatmat(it, catDemanda))
        .map(it => ({
          codigo: String(it.codigo_pesquisa || it.codigo || "").trim(),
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
      const variancia = nums.reduce((acc, v) => acc + Math.pow(v - media, 2), 0) / n;
      desvioPadrao = Math.sqrt(variancia);
    }
    const media4 = Number(media.toFixed(4));
    const dp4 = Number(desvioPadrao.toFixed(4));
    const cvPercent = media4 > 0 ? Number(((dp4 / media4) * 100).toFixed(4)) : 0;

    return {
      n,
      media: media4,
      mediana: Number(mediana.toFixed(4)),
      menor: Number(menor.toFixed(4)),
      maior: Number(maior.toFixed(4)),
      desvioPadrao: dp4,
      cvPercent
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

      const dataRef = a.dataCompra || a.dataResultado;
      if (dataLimiteIso && dataRef && String(dataRef).slice(0, 10) < dataLimiteIso) {
        a.incluido = false;
        a.motivoDescarte = "Contratação anterior ao limite de 12 meses (Art. 5º, I)";
        continue;
      }

      a.incluido = true;
      a.motivoDescarte = "";
      candidatosValidos.push(a);
    }

    // Segundo passo: compatibilidade de unidade (descarta unidade divergente ou ausente se existir >= 1 amostra na unidade da demanda)
    if (unDemNorm) {
      const apiCandidatos = candidatosValidos.filter(a => a.origem !== "manual");
      const temMesmaUnidade = apiCandidatos.some(a =>
        this.normalizarUnidade(a.siglaUnidadeFornecimento || a.nomeUnidadeFornecimento) === unDemNorm
      );
      if (temMesmaUnidade) {
        for (const a of apiCandidatos) {
          const unAmostra = this.normalizarUnidade(a.siglaUnidadeFornecimento || a.nomeUnidadeFornecimento);
          if (!unAmostra) {
            a.incluido = false;
            a.motivoDescarte = "Unidade de fornecimento não informada na contratação (API Compras.gov.br)";
          } else if (unAmostra !== unDemNorm) {
            a.incluido = false;
            a.motivoDescarte = `Unidade de fornecimento divergente (${a.siglaUnidadeFornecimento || a.nomeUnidadeFornecimento} ≠ ${unidadeDemanda})`;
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
      valorAdotado: Number(valorAdotado.toFixed(4)),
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

  _itemTemCatmat(it, catDemanda = "") {
    if (!it || typeof it !== "object") return false;
    if (Boolean(it.fora_catalogo || it.id_item === "CUSTOM")) return false;
    const catItem = String(it.categoria_item || it.tipo_item || catDemanda || "").toLowerCase();
    if (catItem.includes("servi")) return false;
    const cod = String(it.codigo_pesquisa || it.codigo_original || it.codigo || "").trim();
    if (!cod || cod.toUpperCase().includes("CATMAT")) return false;
    return this._isCodigoCatalogoValido(cod);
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
      itensIgnoradosSemCatmat: [],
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
        metodoPadrao: "media",
        numeroPesquisa: "",
        uasg: "153061",
        tituloPesquisa: ""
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

    const catDemanda = String(demanda.categoria || "").toLowerCase();
    const itensDemandaBrutos = Array.isArray(demanda.itens) ? demanda.itens : [];
    const itensComCatmat = [];
    const itensIgnorados = [];

    itensDemandaBrutos.forEach((it, idx) => {
      const codOrig = String(it.codigo || "").trim();
      if (!this._itemTemCatmat(it, demanda.categoria || "")) {
        itensIgnorados.push({
          indice: idx,
          descricao: String(it.descricao || "Item"),
          codigo: codOrig || "-"
        });
        return;
      }
      const vUnitSol = Number(it.valor_unitario_estimado !== undefined ? it.valor_unitario_estimado : (it.valor_unitario || 0));
      const qtd = Math.max(1, Number(it.quantidade || 1));
      itensComCatmat.push({
        indice: idx,
        codigo_original: codOrig,
        codigo_pesquisa: codOrig,
        tipo_item: "material",
        codigo_pdm: "",
        nome_pdm: "",
        descricao: String(it.descricao || "Item"),
        descricao_catmat_oficial: "",
        unidade: String(it.unidade || "UN"),
        quantidade: qtd,
        valor_solicitante: vUnitSol,
        metodo: "media",
        consultado_em: null,
        total_registros_api: 0,
        erro_consulta: "",
        amostras: []
      });
    });

    this._estado.itensIgnoradosSemCatmat = itensIgnorados;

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

      const salvosComCatmat = salva.itens_pesquisa.filter(sIt => this._itemTemCatmat(sIt, catDemanda));
      this._estado.itens = itensComCatmat.map(baseIt => {
        const salvoMatch = salvosComCatmat.find(sIt =>
          Number(sIt.indice) === Number(baseIt.indice) &&
          String(sIt.codigo_pesquisa || sIt.codigo_original || "").trim() === baseIt.codigo_pesquisa
        ) || salvosComCatmat.find(sIt =>
          String(sIt.codigo_pesquisa || sIt.codigo_original || "").trim() === baseIt.codigo_pesquisa &&
          String(sIt.descricao || "").trim() === baseIt.descricao
        );
        if (!salvoMatch) {
          return {
            ...baseIt,
            metodo: this._estado.parametros.metodoPadrao || "media"
          };
        }
        return {
          ...baseIt,
          ...salvoMatch,
          indice: baseIt.indice,
          codigo_original: baseIt.codigo_original,
          codigo_pesquisa: baseIt.codigo_pesquisa,
          tipo_item: "material",
          descricao: baseIt.descricao,
          unidade: baseIt.unidade,
          quantidade: baseIt.quantidade,
          valor_solicitante: baseIt.valor_solicitante
        };
      });
    } else {
      this._estado.itens = itensComCatmat;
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
    const numEl = getVal("pmNumeroPesquisa");
    const uasgEl = getVal("pmUasg");
    const titEl = getVal("pmTituloPesquisa");
    const obsEl = getVal("pmObservacoesMetodologia");

    if (mesesEl !== undefined) this._estado.parametros.meses = Number(mesesEl) || 12;
    if (inicioEl !== undefined) this._estado.parametros.dataInicio = inicioEl;
    if (fimEl !== undefined) this._estado.parametros.dataFim = fimEl;
    if (ufEl !== undefined) this._estado.parametros.estado = ufEl;
    if (esferaEl !== undefined) this._estado.parametros.esfera = esferaEl;
    if (modEl !== undefined) this._estado.parametros.modalidade = modEl;
    if (outEl !== undefined) this._estado.parametros.regraOutlier = outEl;
    if (metEl !== undefined) this._estado.parametros.metodoPadrao = metEl;
    if (numEl !== undefined) this._estado.parametros.numeroPesquisa = numEl.trim();
    if (uasgEl !== undefined) this._estado.parametros.uasg = uasgEl.trim();
    if (titEl !== undefined) this._estado.parametros.tituloPesquisa = titEl.trim();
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
    if (!itens || itens.length === 0) {
      if (typeof mostrarToast === "function") {
        mostrarToast("Esta demanda não possui itens com código CATMAT para pesquisa de preços.", "info");
      }
      return;
    }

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
          it.erro_consulta = "Item sem código CATMAT numérico válido (pesquisa exclusiva para itens com CATMAT).";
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

          projetados = this._ordenarAmostrasPorDataCompraDesc(projetados);

          // Preserva cotações manuais eventualmente já inseridas pelo administrador
          const manuaisExistentes = (Array.isArray(it.amostras) ? it.amostras : []).filter(a => a.origem === "manual");
          const apiLimitados = projetados.slice(0, this.MAX_AMOSTRAS_POR_ITEM);

          if (apiLimitados.length > 0 && apiLimitados[0].codigoPdm) {
            it.codigo_pdm = apiLimitados[0].codigoPdm;
            it.nome_pdm = apiLimitados[0].nomePdm || "";
          }
          const regDescOficial = brutos.find(r => r && (r.descricaoItem || r.descricaoDetalhadaItem));
          if (regDescOficial) {
            it.descricao_catmat_oficial = String(regDescOficial.descricaoItem || regDescOficial.descricaoDetalhadaItem || "").trim();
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

      projetados = this._ordenarAmostrasPorDataCompraDesc(projetados);

      const manuaisExistentes = (Array.isArray(it.amostras) ? it.amostras : []).filter(a => a.origem === "manual");
      const apiLimitados = projetados.slice(0, this.MAX_AMOSTRAS_POR_ITEM);
      if (apiLimitados.length > 0 && apiLimitados[0].codigoPdm) {
        it.codigo_pdm = apiLimitados[0].codigoPdm;
        it.nome_pdm = apiLimitados[0].nomePdm || "";
      }
      const regDescOficial = brutos.find(r => r && (r.descricaoItem || r.descricaoDetalhadaItem));
      if (regDescOficial) {
        it.descricao_catmat_oficial = String(regDescOficial.descricaoItem || regDescOficial.descricaoDetalhadaItem || "").trim();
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
      projetados = this._ordenarAmostrasPorDataCompraDesc(projetados);

      const existentes = Array.isArray(it.amostras) ? it.amostras : [];
      const chaves = new Set(existentes.map(a => `${a.idCompra}|${a.numeroItemCompra}|${a.precoUnitario}`));
      const novos = projetados.filter(p => !chaves.has(`${p.idCompra}|${p.numeroItemCompra}|${p.precoUnitario}`));
      const combinados = this._ordenarAmostrasPorDataCompraDesc([...existentes, ...novos]).slice(0, this.MAX_AMOSTRAS_POR_ITEM);
      if (!it.descricao_catmat_oficial) {
        const regDescOficial = brutos.find(r => r && (r.descricaoItem || r.descricaoDetalhadaItem));
        if (regDescOficial) {
          it.descricao_catmat_oficial = String(regDescOficial.descricaoItem || regDescOficial.descricaoDetalhadaItem || "").trim();
        }
      }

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
        descricao_catmat_oficial: it.descricao_catmat_oficial || "",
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
        badges.push(`<span class="pm-badge pm-badge-warn" title="IN 65/2021 Art. 6º § 4º: Coeficiente de variação acima de 25%.">CV ${av.stats.cvPercent.toFixed(1)}% &gt; 25%</span>`);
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
          <td style="text-align: center;">${av.stats.n >= 2 ? `${av.stats.cvPercent.toFixed(1)}%` : "-"}</td>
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
          <button type="button" class="btn btn-primary" ${this._estado.consultando || this._estado.itens.length === 0 ? "disabled" : ""} onclick="pesquisaMercadoService.executarPesquisaCompleta()" style="width: 100%;">
            <i data-lucide="search" style="width: 15px; height: 15px;"></i>
            ${this._estado.consultando ? "Consultando..." : "Consultar Painel de Preços"}
          </button>
        </div>
      </div>

      ${Array.isArray(this._estado.itensIgnoradosSemCatmat) && this._estado.itensIgnoradosSemCatmat.length > 0 ? `
        <div style="background: #fffbeb; border: 1px solid #fde68a; border-left: 4px solid #d97706; color: #92400e; padding: 0.65rem 0.9rem; border-radius: 6px; font-size: 0.8rem; margin-bottom: 0.85rem;">
          <strong>Pesquisa restrita a itens com CATMAT:</strong> ${this._estado.itensIgnoradosSemCatmat.length} item(ns) desta demanda sem código CATMAT foram desconsiderados automaticamente.
          Para atribuir um código CATMAT a esses itens antes de pesquisar preços, utilize a função <strong>Sugerir CATMAT</strong> em <em>Detalhes da Demanda</em> ou no <em>Painel de Gestão</em>.
        </div>
      ` : ""}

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

      ${this._estado.itens.length > 0 && this._estado.itens.every(it => !it.consultado_em) && !this._estado.consultando ? `
        <div style="background: #eff6ff; border: 1px solid #bfdbfe; color: #1e40af; padding: 0.65rem 0.9rem; border-radius: 6px; font-size: 0.82rem; margin-bottom: 0.85rem;">
          Clique no botão azul <strong>Consultar Painel de Preços</strong> acima para buscar as contratações públicas de todos os itens com CATMAT desta demanda.
        </div>
      ` : ""}

      ${itensComAlertaPar6 > 0 ? `
        <div style="background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; padding: 0.65rem 0.9rem; border-radius: 6px; font-size: 0.8rem; margin-bottom: 0.85rem;">
          <strong>Alerta IN SEGES/ME nº 65/2021 (Art. 6º § 6º):</strong> ${itensComAlertaPar6} item(ns) com pesquisa exclusiva no Painel de Preços apresentam <strong>Média superior à Mediana</strong>. Pela norma, o valor estimado não pode ultrapassar a mediana — clique em <em>Amostras → Usar Mediana</em> ou altere o Método Padrão para Mediana.
        </div>
      ` : ""}

      ${this._estado.itens.length === 0 ? `
        <div style="text-align: center; padding: 2rem 1.25rem; background: #f8fafc; border: 1px dashed #cbd5e1; border-radius: 8px; color: #475569; font-size: 0.88rem; line-height: 1.55;">
          <strong style="color: #1e3a8a; display: block; margin-bottom: 4px;">Nenhum item com código CATMAT válido nesta demanda</strong>
          A Pesquisa de Preços no Painel de Preços opera exclusivamente sobre materiais com código CATMAT. Utilize <strong>Sugerir CATMAT</strong> nos detalhes da demanda para classificar os itens pendentes.
        </div>
      ` : `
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
      `}

      <div style="display: grid; grid-template-columns: 1.5fr 1fr; gap: 1rem; margin-top: 1rem; align-items: start;">
        <div>
          <div style="display: grid; grid-template-columns: 1fr 0.8fr 2fr; gap: 0.65rem; margin-bottom: 0.65rem;">
            <div class="form-group" style="margin-bottom: 0;">
              <label for="pmNumeroPesquisa" style="font-size: 0.76rem;">Número da Pesquisa</label>
              <input type="text" id="pmNumeroPesquisa" class="form-control" style="padding: 0.35rem 0.55rem; font-size: 0.8rem;" value="${this._escapeHtml(p.numeroPesquisa || `${d.id}/${new Date().getFullYear()}`)}" placeholder="Ex.: ${this._escapeHtml(d.id)}/${new Date().getFullYear()}">
            </div>
            <div class="form-group" style="margin-bottom: 0;">
              <label for="pmUasg" style="font-size: 0.76rem;">UASG</label>
              <input type="text" id="pmUasg" class="form-control" style="padding: 0.35rem 0.55rem; font-size: 0.8rem;" value="${this._escapeHtml(p.uasg || "153061")}" placeholder="153061">
            </div>
            <div class="form-group" style="margin-bottom: 0;">
              <label for="pmTituloPesquisa" style="font-size: 0.76rem;">Título da Pesquisa</label>
              <input type="text" id="pmTituloPesquisa" class="form-control" style="padding: 0.35rem 0.55rem; font-size: 0.8rem;" value="${this._escapeHtml(this._resolverTituloPadrao(d, this._estado.itens))}" placeholder="Título do relatório">
            </div>
          </div>
          <div class="form-group" style="margin-bottom: 0;">
            <label for="pmObservacoesMetodologia">Observações / Justificativas Metodológicas (IN 65/2021 Art. 3º, VI; Art. 5º § 1º; Art. 6º § 5º)</label>
            <textarea id="pmObservacoesMetodologia" class="form-control" rows="3" placeholder="Registre aqui observações do relatório, justificativas para eventual impossibilidade de uso dos incisos I/II (Art. 5º § 1º), adoção de menos de 3 preços (Art. 6º § 5º) ou critérios de saneamento (Art. 6º § 3º)...">${this._escapeHtml(this._estado.observacoesMetodologia)}</textarea>
          </div>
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

    const itens = Array.isArray(this._estado.itens) ? this._estado.itens : [];
    if (itens.length === 0) {
      if (typeof mostrarToast === "function") {
        mostrarToast("Esta demanda não possui itens com código CATMAT para pesquisa de preços.", "info");
      }
      return;
    }

    const d = this._estado.demanda;
    const p = this._estado.parametros || {};
    const sessao = typeof authService !== "undefined" ? authService.obterSessao() : null;
    const agenteNome = ((sessao && sessao.nome) || "Administrador").trim();
    const esc = (v) => this._escapeHtml(v);

    const printWindow = window.open("", "_blank", "width=900,height=950");
    if (!printWindow) {
      if (typeof mostrarToast === "function") {
        mostrarToast("Permita pop-ups no navegador para gerar o relatório PDF.", "error");
      }
      return;
    }

    const anoAtual = new Date().getFullYear();
    const numeroPesquisa = (p.numeroPesquisa && String(p.numeroPesquisa).trim()) || `${d.id}/${anoAtual}`;
    const uasg = (p.uasg && String(p.uasg).trim()) || "153061";
    const statusPesquisa = this._estado.statusPesquisa || "Rascunho";
    const tituloPesquisa = this._resolverTituloPadrao(d, itens);
    const observacoesTxt = (this._estado.observacoesMetodologia && String(this._estado.observacoesMetodologia).trim())
      || (d.justificativa && String(d.justificativa).trim())
      || "-";
    const emitidoEm = this._formatarDataHoraEmissao(new Date());

    let totalPesquisado = 0;
    let itensComAmostrasValidas = 0;

    const periodoTexto = Number(p.meses) === 12
      ? "Período: 12 Meses"
      : (Number(p.meses) === 6
        ? "Período: 6 Meses"
        : `Período: ${this._formatarDataBr(p.dataInicio)} a ${this._formatarDataBr(p.dataFim)}`);

    const filtrosExtras = [];
    if (p.estado) filtrosExtras.push(`UF: ${p.estado}`);
    if (p.esfera) {
      const esferaMap = { F: "Federal", E: "Estadual", M: "Municipal" };
      filtrosExtras.push(`Esfera: ${esferaMap[p.esfera] || p.esfera}`);
    }
    if (p.modalidade) {
      filtrosExtras.push(`Modalidade: ${this.MODALIDADES_MAP[p.modalidade] || p.modalidade}`);
    }

    const blocosItensHtml = itens.map((it, idx) => {
      const av = this.avaliarConformidadeItem(it);
      const subPesq = Number(it.quantidade || 0) * av.valorAdotado;
      totalPesquisado += subPesq;
      if (av.stats.n > 0) itensComAmostrasValidas++;

      const cod = String(it.codigo_pesquisa || it.codigo_original || "").trim();
      const amostrasOrig = Array.isArray(it.amostras) ? it.amostras : [];
      const amostraComDesc = amostrasOrig.find(a => a && a.origem !== "manual" && a.descricaoItem);
      const descOficialPdf = (it.descricao_catmat_oficial && String(it.descricao_catmat_oficial).trim())
        || (amostraComDesc && String(amostraComDesc.descricaoItem).trim())
        || it.descricao
        || "-";
      const descricaoCompleta = cod ? `${cod} - ${descOficialPdf}` : descOficialPdf;

      const amostraMesmaUnidade = amostrasOrig.find(a =>
        a && a.nomeUnidadeFornecimento && this.normalizarUnidade(a.siglaUnidadeFornecimento) === this.normalizarUnidade(it.unidade)
      ) || amostrasOrig.find(a => a && a.nomeUnidadeFornecimento);
      const unidadeItemExtenso = this._formatarUnidadeExtenso(
        (amostraMesmaUnidade && amostraMesmaUnidade.nomeUnidadeFornecimento) || it.unidade
      );

      const metodoLabel = av.metodo === "mediana"
        ? "Mediana"
        : (av.metodo === "menor" ? "Menor Preço" : "Média");

      const pontoAzul = `<span class="dot-metodo" aria-hidden="true"></span>`;

      // Ordena cópia rasa por dataCompra (mais recente primeiro), igual ao portal Compras.gov.br, sem mutar _estado.itens
      const amostrasOrdenadas = this._ordenarAmostrasPorDataCompraDesc(amostrasOrig);

      const linhasAmostrasHtml = amostrasOrdenadas.length > 0
        ? amostrasOrdenadas.map((am, aIdx) => {
          const inciso = this._extrairIncisoRomano(am);
          const nomeOrgao = this._formatarNomeOrgaoRelatorio(am);
          const qtdAmostra = am.quantidade !== undefined && am.quantidade !== null && am.quantidade !== ""
            ? String(am.quantidade)
            : "-";
          const unRawAmostra = am.origem === "manual"
            ? (am.nomeUnidadeFornecimento || am.siglaUnidadeFornecimento || it.unidade)
            : (am.nomeUnidadeFornecimento || am.siglaUnidadeFornecimento || "");
          const unAmostra = String(unRawAmostra || "").trim()
            ? this._formatarUnidadeExtenso(unRawAmostra)
            : "-";
          const precoAmostra = this._formatarMoeda4(am.precoUnitario);
          const dataAmostra = this._formatarDataBr(am.dataCompra || am.dataResultado);
          const compoe = am.incluido ? "Sim" : "Não";

          return `
            <tr>
              <td class="col-num">${aIdx + 1}</td>
              <td class="col-inciso">${esc(inciso)}</td>
              <td class="col-nome">${esc(nomeOrgao)}</td>
              <td class="col-qtd">${esc(qtdAmostra)}</td>
              <td class="col-un">${esc(unAmostra)}</td>
              <td class="col-preco">${esc(precoAmostra)}</td>
              <td class="col-data">${esc(dataAmostra)}</td>
              <td class="col-compoe">${compoe}</td>
            </tr>
          `;
        }).join("")
        : `
          <tr>
            <td colspan="8" style="text-align: center; padding: 12px 6px; color: #555555;">Nenhuma amostra registrada para este item.</td>
          </tr>
        `;

      return `
        <div class="item-bloco">
          <div class="item-subtitulo">Item: ${idx + 1}</div>

          <div class="card-consolidacao">
            <div class="card-topo-grid">
              <div>
                <div class="card-label">Descrição do item</div>
                <div class="card-desc-val">${esc(descricaoCompleta)}</div>
              </div>
              <div>
                <div class="card-label">Unidade de Fornecimento</div>
                <div class="card-val">${esc(unidadeItemExtenso)}</div>
              </div>
              <div>
                <div class="card-label">Quantidade</div>
                <div class="card-val">${esc(it.quantidade)}</div>
              </div>
            </div>

            <div class="consolidacao-titulo">Consolidação dos preços cotados</div>

            <div class="consolidacao-grid">
              <div>
                <div class="metric-label">${av.metodo === "menor" ? pontoAzul : ""}Menor Preço</div>
                <div class="metric-val">${av.stats.n > 0 ? esc(this._formatarMoeda4(av.stats.menor)) : "R$ 0,0000"}</div>
              </div>
              <div>
                <div class="metric-label">${av.metodo === "media" ? pontoAzul : ""}Média</div>
                <div class="metric-val">${av.stats.n > 0 ? esc(this._formatarMoeda4(av.stats.media)) : "R$ 0,0000"}</div>
              </div>
              <div>
                <div class="metric-label">${av.metodo === "mediana" ? pontoAzul : ""}Mediana</div>
                <div class="metric-val">${av.stats.n > 0 ? esc(this._formatarMoeda4(av.stats.mediana)) : "R$ 0,0000"}</div>
              </div>
              <div class="stats-direita">
                <div><span class="stat-blue">Coeficiente de Variação:</span> ${av.stats.n >= 2 ? esc(this._formatarNumero4(av.stats.cvPercent)) + "%" : "0,0000%"}</div>
                <div><span class="stat-blue">Desvio Padrão:</span> ${av.stats.n >= 2 ? esc(this._formatarNumero4(av.stats.desvioPadrao)) : "0,0000"}</div>
                <div><span class="stat-blue">Maior Preço:</span> ${av.stats.n > 0 ? esc(this._formatarMoeda4(av.stats.maior)) : "R$ 0,0000"}</div>
              </div>
            </div>

            <div class="metodo-adotado">
              <strong>Método de cálculo adotado:</strong> ${esc(metodoLabel)}
            </div>
          </div>

          <div class="filtro-aplicado-box">
            <div class="filtro-titulo">Filtro Aplicado</div>
            <div class="filtro-detalhe">${esc(periodoTexto)}${filtrosExtras.length > 0 ? " &nbsp;&bull;&nbsp; " + esc(filtrosExtras.join("  •  ")) : ""}</div>
          </div>

          <table class="tabela-amostras">
            <thead>
              <tr>
                <th class="col-num">Nº</th>
                <th class="col-inciso">Inciso</th>
                <th class="col-nome">Nome</th>
                <th class="col-qtd">Quantidade</th>
                <th class="col-un">Unidade</th>
                <th class="col-preco">Preço unitário</th>
                <th class="col-data">Data</th>
                <th class="col-compoe">Compõe</th>
              </tr>
            </thead>
            <tbody>
              ${linhasAmostrasHtml}
            </tbody>
          </table>
        </div>
      `;
    }).join("");

    const totalItensCotados = itensComAmostrasValidas > 0 ? itensComAmostrasValidas : itens.length;

    const docHtml = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <title>Relatório de pesquisa de preço — Pesquisa ${esc(numeroPesquisa)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="stylesheet" href="https://cdngovbr-ds.estaleiro.serpro.gov.br/design-system/fonts/rawline/css/rawline.css">
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Raleway:wght@300;400;500;600;700&display=swap">
  <style>
    @page {
      size: A4 portrait;
      margin: 10mm 10mm 14mm 10mm;
      @top-left { content: none; }
      @top-center { content: none; }
      @top-right { content: none; }
      @bottom-left { content: none; }
      @bottom-center { content: none; }
      @bottom-right {
        content: counter(page) " de " counter(pages);
        font-family: 'Rawline', 'Raleway', 'Segoe UI', Arial, sans-serif;
        font-size: 8.5pt;
        color: #333333;
      }
    }

    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }

    html, body {
      margin: 0;
      padding: 0;
      background: #e5e7eb;
      color: #111111;
      font-family: 'Rawline', 'Raleway', 'Segoe UI', Arial, sans-serif;
      font-variant-numeric: lining-nums;
      font-size: 9pt;
      line-height: 1.38;
    }

    .toolbar-print {
      position: sticky;
      top: 0;
      z-index: 50;
      background: #1e293b;
      color: #f8fafc;
      padding: 10px 18px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      font-size: 12px;
      box-shadow: 0 2px 6px rgba(0, 0, 0, 0.2);
    }

    .toolbar-print button {
      background: #1351B4;
      color: #ffffff;
      border: none;
      border-radius: 4px;
      padding: 8px 16px;
      font-weight: 600;
      cursor: pointer;
      font-size: 13px;
    }

    .toolbar-print button:hover {
      background: #0c3d8a;
    }

    .folha-a4 {
      width: 210mm;
      min-height: 297mm;
      margin: 18px auto 28px auto;
      background: #ffffff;
      padding: 10mm 10mm 14mm 10mm;
      box-shadow: 0 4px 18px rgba(0, 0, 0, 0.15);
    }

    /* Cabeçalho institucional */
    .topo-marca {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding-bottom: 10px;
      border-bottom: 2.5px solid #1351B4;
      margin-bottom: 16px;
    }

    .marca-esquerda {
      display: flex;
      align-items: center;
      gap: 10px;
    }

    .marca-wordmark {
      font-size: 15.5pt;
      font-weight: 600;
      color: #1351B4;
      letter-spacing: -0.015em;
      line-height: 1.1;
    }

    .marca-fonte {
      font-size: 7.8pt;
      color: #555555;
      font-weight: 500;
      text-align: right;
    }

    /* Títulos principais */
    .titulo-relatorio {
      font-size: 20pt;
      font-weight: 400;
      color: #111111;
      margin: 0 0 4px 0;
      line-height: 1.15;
    }

    .subtitulo-relatorio {
      font-size: 12.5pt;
      font-weight: 400;
      color: #333333;
      margin: 0 0 14px 0;
    }

    .data-emissao {
      font-size: 8.5pt;
      font-weight: 700;
      color: #111111;
      margin: 0 0 8px 0;
    }

    .regra-escura {
      border: none;
      border-top: 2px solid #222222;
      margin: 0 0 12px 0;
    }

    .secao-titulo {
      font-size: 14pt;
      font-weight: 600;
      color: #111111;
      margin: 0 0 12px 0;
    }

    /* Informações básicas */
    .info-basica-wrap {
      padding-left: 14px;
      margin-bottom: 14px;
    }

    .info-grid-4 {
      display: grid;
      grid-template-columns: 1.3fr 0.7fr 0.9fr 2.2fr;
      gap: 12px;
      margin-bottom: 12px;
    }

    .info-campo-label {
      font-size: 9pt;
      font-weight: 700;
      color: #111111;
      margin-bottom: 3px;
    }

    .info-campo-valor {
      font-size: 8.5pt;
      font-weight: 400;
      color: #111111;
    }

    .info-linha {
      font-size: 8.5pt;
      color: #111111;
      margin-bottom: 10px;
      line-height: 1.4;
    }

    .info-linha strong {
      font-size: 9pt;
      font-weight: 700;
    }

    .info-totais {
      display: flex;
      flex-wrap: wrap;
      gap: 48px;
      font-size: 9pt;
      color: #111111;
      margin-top: 2px;
      margin-bottom: 4px;
    }

    .info-totais strong {
      font-weight: 700;
    }

    /* Itens cotados */
    .item-bloco {
      margin-bottom: 18px;
    }

    .item-subtitulo {
      font-size: 12pt;
      font-weight: 400;
      color: #111111;
      margin: 4px 0 10px 0;
    }

    .card-consolidacao {
      background: #EDEDED;
      padding: 16px 18px 14px 18px;
      margin-bottom: 10px;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .card-topo-grid {
      display: grid;
      grid-template-columns: 2.8fr 1.3fr 0.9fr;
      gap: 18px;
      margin-bottom: 20px;
      align-items: start;
    }

    .card-label {
      font-size: 9.5pt;
      font-weight: 700;
      color: #111111;
      margin-bottom: 6px;
    }

    .card-desc-val {
      font-size: 8.3pt;
      color: #111111;
      line-height: 1.35;
    }

    .card-val {
      font-size: 8.5pt;
      color: #111111;
    }

    .consolidacao-titulo {
      font-size: 9.5pt;
      font-weight: 700;
      color: #111111;
      margin-bottom: 10px;
    }

    .consolidacao-grid {
      display: grid;
      grid-template-columns: 1fr 1fr 1fr 1.65fr;
      gap: 10px;
      align-items: start;
      margin-bottom: 12px;
    }

    .metric-label {
      font-size: 8.5pt;
      color: #2670E8;
      margin-bottom: 5px;
      display: flex;
      align-items: center;
      gap: 5px;
    }

    .dot-metodo {
      display: inline-block;
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: #155BCB;
      flex-shrink: 0;
    }

    .metric-val {
      font-size: 8.8pt;
      color: #111111;
      font-weight: 400;
    }

    .stats-direita {
      font-size: 8.2pt;
      color: #111111;
      line-height: 1.5;
    }

    .stat-blue {
      color: #2670E8;
    }

    .metodo-adotado {
      font-size: 8.5pt;
      color: #111111;
    }

    .metodo-adotado strong {
      font-weight: 700;
    }

    /* Filtro aplicado */
    .filtro-aplicado-box {
      margin-left: 28px;
      margin-top: 8px;
      margin-bottom: 6px;
    }

    .filtro-titulo {
      font-size: 9pt;
      font-weight: 400;
      color: #111111;
      margin-bottom: 2px;
    }

    .filtro-detalhe {
      font-size: 7.5pt;
      font-weight: 700;
      color: #111111;
    }

    /* Tabela de amostras sem bordas */
    .tabela-amostras {
      width: 100%;
      border-collapse: collapse;
      border: none;
      margin-bottom: 12px;
      font-size: 8pt;
      color: #111111;
    }

    .tabela-amostras thead {
      display: table-row-group;
    }

    .tabela-amostras thead tr {
      background: #E8F0F8;
    }

    .tabela-amostras th {
      color: #1351B4;
      font-size: 8.5pt;
      font-weight: 700;
      padding: 6px 4px;
      border: none;
      text-align: left;
      white-space: nowrap;
    }

    .tabela-amostras tbody tr {
      background: #ffffff;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .tabela-amostras td {
      padding: 4px 4px;
      border: none;
      vertical-align: middle;
      line-height: 1.28;
    }

    .tabela-amostras .col-num { width: 5%; text-align: center; }
    .tabela-amostras .col-inciso { width: 7%; text-align: center; }
    .tabela-amostras .col-nome { width: 30%; text-align: left; }
    .tabela-amostras .col-qtd { width: 10%; text-align: right; }
    .tabela-amostras .col-un { width: 15%; text-align: left; padding-left: 8px; }
    .tabela-amostras .col-preco { width: 14%; text-align: right; white-space: nowrap; }
    .tabela-amostras .col-data { width: 11%; text-align: center; white-space: nowrap; }
    .tabela-amostras .col-compoe { width: 8%; text-align: center; }

    /* Legenda e Memória de cálculo */
    .legenda-wrap {
      margin-top: 8px;
      margin-bottom: 10px;
      font-size: 8pt;
      color: #111111;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .legenda-titulo {
      font-size: 8.5pt;
      font-weight: 700;
      margin-bottom: 4px;
    }

    .legenda-item {
      display: flex;
      align-items: center;
      gap: 5px;
      margin-bottom: 2px;
    }

    .legenda-info-i {
      display: inline-block;
      width: 12px;
      text-align: center;
      font-weight: 700;
      font-size: 9.5pt;
      font-family: Georgia, 'Times New Roman', serif;
      color: #111111;
    }

    .memoria-wrap {
      font-size: 8.5pt;
      color: #111111;
      line-height: 1.5;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .memoria-wrap p {
      margin: 0 0 3px 0;
    }

    .formula-svg {
      margin: 3px 0 6px 0;
    }

    @media print {
      html, body {
        background: #ffffff !important;
      }
      .toolbar-print {
        display: none !important;
      }
      .folha-a4 {
        width: auto;
        min-height: auto;
        margin: 0;
        padding: 0;
        box-shadow: none;
      }
    }
  </style>
</head>
<body>
  <div class="toolbar-print no-print">
    <span><strong>Dica:</strong> Na janela de impressão, selecione <strong>Salvar como PDF</strong>, papel <strong>A4</strong> (Retrato) e marque <strong>Gráficos de segundo plano</strong>.</span>
    <button type="button" onclick="window.print()">Imprimir / Salvar PDF</button>
  </div>

  <div class="folha-a4">
    <header class="topo-marca">
      <div class="marca-esquerda">
        <svg width="32" height="30" viewBox="0 0 36 34" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
          <path d="M18 2C9.716 2 3 8.716 3 17C3 25.284 9.716 32 18 32C24.476 32 30.002 27.893 32.11 22.14H25.78C24.084 24.996 21.24 26.8 18 26.8C12.588 26.8 8.2 22.412 8.2 17C8.2 11.588 12.588 7.2 18 7.2C22.45 7.2 26.204 10.17 27.405 14.24H18.4V19.1H32.85C32.95 18.41 33 17.71 33 17C33 8.716 26.284 2 18 2Z" fill="#1351B4"/>
          <path d="M18.2 12.4L24.8 19.0L21.5 22.3L14.9 15.7L18.2 12.4Z" fill="#1351B4"/>
        </svg>
        <div class="marca-wordmark">Pesquisa de Preços &middot; IAD/UFJF</div>
      </div>
      <div class="marca-fonte">Fonte: Dados Abertos Compras.gov.br</div>
    </header>

    <h1 class="titulo-relatorio">Relatório de pesquisa de preço</h1>
    <div class="subtitulo-relatorio">Relatório Resumido</div>
    <div class="data-emissao">Relatório emitido em ${esc(emitidoEm)}</div>
    <hr class="regra-escura">

    <h2 class="secao-titulo">Informações básicas</h2>
    <div class="info-basica-wrap">
      <div class="info-grid-4">
        <div>
          <div class="info-campo-label">Número da Pesquisa</div>
          <div class="info-campo-valor">${esc(numeroPesquisa)}</div>
        </div>
        <div>
          <div class="info-campo-label">UASG</div>
          <div class="info-campo-valor">${esc(uasg)}</div>
        </div>
        <div>
          <div class="info-campo-label">Status</div>
          <div class="info-campo-valor">${esc(statusPesquisa)}</div>
        </div>
        <div>
          <div class="info-campo-label">Editado por</div>
          <div class="info-campo-valor">${esc(agenteNome.toUpperCase())}</div>
        </div>
      </div>

      <div class="info-linha"><strong>Título:</strong> ${esc(tituloPesquisa)}</div>
      <div class="info-linha"><strong>Observações:</strong> ${esc(observacoesTxt)}</div>

      <div class="info-totais">
        <div><strong>Total de itens cotados:</strong> ${totalItensCotados}</div>
        <div><strong>Valor total da pesquisa de preços:</strong> ${esc(this._formatarMoeda4(totalPesquisado))}</div>
      </div>
    </div>
    <hr class="regra-escura">

    <h2 class="secao-titulo">Itens cotados</h2>
    ${blocosItensHtml}

    <div class="legenda-wrap">
      <div class="legenda-titulo">Legenda:</div>
      <div class="legenda-item">
        <svg width="12" height="11" viewBox="0 0 14 13" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
          <path d="M7 0.5L13.5 12.2H0.5L7 0.5Z" fill="#1351B4"/>
          <rect x="6.35" y="4.2" width="1.3" height="4.4" fill="#FFFFFF"/>
          <rect x="6.35" y="9.5" width="1.3" height="1.3" fill="#FFFFFF"/>
        </svg>
        <span>Compra ou item com evento alteração de situação após homologação.</span>
      </div>
      <div class="legenda-item">
        <span class="legenda-info-i">i</span>
        <span>Compra ou item sofreu atualização após homologação.</span>
      </div>
    </div>

    <hr class="regra-escura">

    <div class="memoria-wrap">
      <p>Memória de cálculo (Art.3º, inciso VII – IN SEGES/ME nº 65, de 7 de julho de 2021):</p>
      <p>- Média: corresponde à soma dos valores das amostras que compõem a pesquisa, dividida pelo número de amostras que compõem a pesquisa.</p>
      <p>- Mediana: medida de tendência central das amostras que compõem a pesquisa que corresponde ao valor central do conjunto de valores extraídos.</p>
      <p>- Desvio Padrão: É a raiz quadrada da variância de X ou também conhecido como a raiz quadrada do valor médio entre (X-µ)², onde µ representa a média aritmética dos valores que compõem a pesquisa.</p>
      <div class="formula-svg">
        <svg width="150" height="42" viewBox="0 0 150 42" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Fórmula do Desvio Padrão">
          <text x="2" y="25" font-family="Georgia, 'Times New Roman', serif" font-style="italic" font-size="13" fill="#111111">D</text>
          <text x="15" y="25" font-family="Georgia, 'Times New Roman', serif" font-size="13" fill="#111111">=</text>
          <text x="28" y="13" font-family="Georgia, 'Times New Roman', serif" font-size="8.5" fill="#111111">2</text>
          <path d="M27 24 L31 24 L35 37 L42 4 L120 4" fill="none" stroke="#111111" stroke-width="1.15" stroke-linejoin="round"/>
          <text x="45" y="18" font-family="Georgia, 'Times New Roman', serif" font-size="14" fill="#111111">&#8721;</text>
          <text x="55" y="10" font-family="Georgia, 'Times New Roman', serif" font-style="italic" font-size="8" fill="#111111">n</text>
          <text x="54" y="21" font-family="Georgia, 'Times New Roman', serif" font-style="italic" font-size="8" fill="#111111">i=1</text>
          <text x="67" y="17" font-family="Georgia, 'Times New Roman', serif" font-size="12" fill="#111111">(</text>
          <text x="72" y="17" font-family="Georgia, 'Times New Roman', serif" font-style="italic" font-size="12" fill="#111111">x</text>
          <text x="80" y="17" font-family="Georgia, 'Times New Roman', serif" font-size="12" fill="#111111">&minus;</text>
          <text x="90" y="17" font-family="Georgia, 'Times New Roman', serif" font-style="italic" font-size="12" fill="#111111">&mu;</text>
          <text x="98" y="17" font-family="Georgia, 'Times New Roman', serif" font-size="12" fill="#111111">)</text>
          <text x="103" y="12" font-family="Georgia, 'Times New Roman', serif" font-size="8" fill="#111111">2</text>
          <line x1="45" y1="24" x2="114" y2="24" stroke="#111111" stroke-width="1"/>
          <text x="77" y="36" font-family="Georgia, 'Times New Roman', serif" font-style="italic" font-size="11.5" fill="#111111">n</text>
        </svg>
      </div>
      <p>- Coeficiente de variação: É uma medida de dispersão calculada entre a divisão do desvio padrão e a média aritmética dos valores que compõem a pesquisa.</p>
      <div class="formula-svg">
        <svg width="70" height="32" viewBox="0 0 70 32" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Fórmula do Coeficiente de Variação">
          <text x="2" y="20" font-family="Georgia, 'Times New Roman', serif" font-style="italic" font-size="12.5" fill="#111111">CV</text>
          <text x="23" y="20" font-family="Georgia, 'Times New Roman', serif" font-size="12.5" fill="#111111">=</text>
          <text x="38" y="13" font-family="Georgia, 'Times New Roman', serif" font-style="italic" font-size="11.5" fill="#111111">D</text>
          <line x1="36" y1="16.5" x2="50" y2="16.5" stroke="#111111" stroke-width="1"/>
          <text x="39" y="28" font-family="Georgia, 'Times New Roman', serif" font-style="italic" font-size="11.5" fill="#111111">&mu;</text>
        </svg>
      </div>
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
    if (!Array.isArray(this._estado.itens) || this._estado.itens.length === 0) {
      if (typeof mostrarToast === "function") {
        mostrarToast("Esta demanda não possui itens com código CATMAT para pesquisa de preços.", "info");
      }
      return;
    }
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
