/**
 * demandas-supabase.js - Camada de Integração de Demandas de Licitação com Supabase
 * Tabela Oficial: demandas_dfd (Persistência em Nuvem Compartilhada em Tempo Real)
 */

const demandasSupabase = {
  TABELA: "demandas_dfd",

  /**
   * Salva ou atualiza uma demanda no Supabase
   */
  async salvarDemanda(dados, idExistente = null) {
    const usuarioLogado = typeof authService !== "undefined" ? authService.obterSessao() : null;
    const totalDemanda = dados.itens.reduce((acc, it) => acc + (Number(it.quantidade || 0) * Number(it.valor_unitario || 0)), 0);

    // Valida se usuario_id é um UUID válido (36 chars com hífens)
    let validUserId = null;
    if (usuarioLogado?.id && typeof usuarioLogado.id === 'string' && usuarioLogado.id.length === 36 && usuarioLogado.id.includes('-')) {
      validUserId = usuarioLogado.id;
    }

    const payload = {
      nome_solicitante: dados.solicitante.nome,
      setor_solicitante: dados.solicitante.setor,
      siape: dados.solicitante.siape,
      email: dados.solicitante.email,
      categoria: dados.solicitante.categoria || 'Consumo',
      justificativa: dados.solicitante.justificativa,
      status: dados.status || 'Cadastrada',
      total_itens: dados.itens.length,
      estimativa_total: totalDemanda,
      itens: dados.itens.map(it => ({
        id_item: it.id_item || null,
        codigo: it.codigo,
        descricao: it.descricao,
        elemento: it.elemento,
        desc_elemento: it.desc_elemento,
        subelemento: it.subelemento,
        desc_subelemento: it.desc_subelemento,
        unidade: it.unidade,
        categoria_item: it.categoria_item || (String(it.elemento || '').trim() === '449052' ? 'Permanente' : (dados.solicitante.categoria === 'Permanente' || dados.solicitante.categoria === 'Serviços' ? dados.solicitante.categoria : 'Consumo')),
        fora_catalogo: Boolean(it.fora_catalogo || it.id_item === 'CUSTOM'),
        quantidade: Math.max(1, Math.floor(Number(it.quantidade || 1))),
        valor_unitario: Number(it.valor_unitario || 0),
        valor_total: Math.max(1, Math.floor(Number(it.quantidade || 1))) * Number(it.valor_unitario || 0),
        prioridade: it.prioridade || 'Média',
        links: it.links || '',
        justificativa: it.justificativa || '',
        especificacoes: it.especificacoes || it.observacoes || ''
      })),
      usuario_id: validUserId,
      updated_at: new Date().toISOString()
    };

    if (dados.observacoes_admin !== undefined) {
      payload.observacoes_admin = dados.observacoes_admin;
    }

    const supUrl = window.SUPABASE_URL || "https://ctjntgierhsjxuwkiyzz.supabase.co";
    const supKey = window.SUPABASE_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImN0am50Z2llcmhzanh1d2tpeXp6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjkwNDA3NzQsImV4cCI6MjA4NDYxNjc3NH0.NnEUMEQkhJXV2816-h2k1ElhjmkSWJ-mYfnu_hs8CL8";

    // 1. Tenta salvar via REST API direta nativa (livre de bloqueios de SDK ou sessão)
    try {
      const payloadEnvio = { ...payload };
      if (idExistente && !isNaN(Number(idExistente))) {
        payloadEnvio.id = Number(idExistente);
      } else {
        payloadEnvio.created_at = new Date().toISOString();
      }

      const resp = await fetch(`${supUrl}/rest/v1/${this.TABELA}`, {
        method: 'POST',
        headers: {
          'apikey': supKey,
          'Authorization': `Bearer ${supKey}`,
          'Content-Type': 'application/json',
          'Prefer': 'resolution=merge-duplicates,return=representation'
        },
        body: JSON.stringify([payloadEnvio])
      });

      if (resp.ok) {
        const resJson = await resp.json();
        if (Array.isArray(resJson) && resJson.length > 0) {
          return { sucesso: true, id: resJson[0].id, data: resJson[0] };
        }
      } else {
        const errTxt = await resp.text();
        console.warn("REST direto retornou erro ao salvar:", resp.status, errTxt);
      }
    } catch (e) {
      console.warn("Falha no REST direto ao salvar demanda:", e);
    }

    // 2. Fallback via SDK SupabaseClient
    try {
      if (idExistente && !isNaN(Number(idExistente))) {
        // Atualizar demanda existente no Supabase via upsert (POST)
        payload.id = Number(idExistente);
        const { data, error } = await window.supabaseClient
          .from(this.TABELA)
          .upsert([payload])
          .select();

        if (error) {
          console.warn("Aviso no upsert via ID, tentando inserção alternativa:", error);
          delete payload.id;
          payload.created_at = new Date().toISOString();
          const { data: dataIns, error: errIns } = await window.supabaseClient
            .from(this.TABELA)
            .insert([payload])
            .select();
          if (errIns) {
            console.error("Erro na inserção alternativa:", errIns);
            return { sucesso: false, erro: errIns.message };
          }
          const rec = dataIns && dataIns.length > 0 ? dataIns[0] : null;
          return { sucesso: true, id: rec?.id || null, data: rec };
        }
        return { sucesso: true, id: payload.id, data: data ? data[0] : null, atualizado: true };
      } else {
        // Inserir nova demanda no Supabase (POST)
        payload.created_at = new Date().toISOString();

        const { data, error } = await window.supabaseClient
          .from(this.TABELA)
          .insert([payload])
          .select();

        if (error) {
          console.error("Erro ao inserir no Supabase:", error);
          return { sucesso: false, erro: error.message };
        }
        const novoRegistro = data && data.length > 0 ? data[0] : null;
        return { sucesso: true, id: novoRegistro?.id || null, data: novoRegistro };
      }
    } catch (err) {
      console.error("Exceção ao salvar demanda no Supabase:", err);
      return { sucesso: false, erro: err.message };
    }
  },

  /**
   * Lista demandas salvas no Supabase
   */
  async listarDemandas(filtroStatus = "todos") {
    const supUrl = window.SUPABASE_URL || "https://ctjntgierhsjxuwkiyzz.supabase.co";
    const supKey = window.SUPABASE_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImN0am50Z2llcmhzanh1d2tpeXp6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjkwNDA3NzQsImV4cCI6MjA4NDYxNjc3NH0.NnEUMEQkhJXV2816-h2k1ElhjmkSWJ-mYfnu_hs8CL8";

    // 1. Tenta via REST API direta nativa (livre de estado de sessão, mais rápida e 100% confiável)
    try {
      let url = `${supUrl}/rest/v1/${this.TABELA}?select=*&order=created_at.desc`;
      if (filtroStatus && filtroStatus !== "todos") {
        url += `&status=eq.${encodeURIComponent(filtroStatus)}`;
      }
      const resp = await fetch(url, {
        headers: {
          'apikey': supKey,
          'Authorization': `Bearer ${supKey}`
        }
      });
      if (resp.ok) {
        const dados = await resp.json();
        if (Array.isArray(dados)) {
          return dados;
        }
      } else {
        console.warn("REST direto retornou erro ao listar:", resp.status);
      }
    } catch (e) {
      console.warn("REST direto falhou, tentando cliente Supabase:", e);
    }

    // 2. Fallback via SDK SupabaseClient
    if (window.supabaseClient) {
      try {
        let query = window.supabaseClient
          .from(this.TABELA)
          .select("*")
          .order("created_at", { ascending: false });

        if (filtroStatus && filtroStatus !== "todos") {
          query = query.eq("status", filtroStatus);
        }

        const { data, error } = await query;
        if (!error && data) return data;
      } catch (err) {
        console.error("Exceção ao listar demandas do Supabase:", err);
      }
    }

    return null;
  },

  /**
   * Atualiza o status de uma demanda (Painel da Secretaria / Administração)
   * Usa GET + POST (upsert) para evitar bloqueios de CORS/proxy com HTTP PATCH
   */
  async atualizarStatus(id, novoStatus, observacoesAdmin = null) {
    if (!id) return false;

    const supUrl = window.SUPABASE_URL || "https://ctjntgierhsjxuwkiyzz.supabase.co";
    const supKey = window.SUPABASE_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImN0am50Z2llcmhzanh1d2tpeXp6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjkwNDA3NzQsImV4cCI6MjA4NDYxNjc3NH0.NnEUMEQkhJXV2816-h2k1ElhjmkSWJ-mYfnu_hs8CL8";
    let atualizado = false;

    // 1. Tenta REST direto via GET + POST upsert (livre de HTTP PATCH)
    try {
      const respGet = await fetch(`${supUrl}/rest/v1/${this.TABELA}?id=eq.${encodeURIComponent(id)}&limit=1`, {
        headers: {
          'apikey': supKey,
          'Authorization': `Bearer ${supKey}`
        }
      });

      if (respGet.ok) {
        const reg = await respGet.json();
        if (Array.isArray(reg) && reg.length > 0) {
          const atualizadoObj = {
            ...reg[0],
            status: novoStatus,
            updated_at: new Date().toISOString()
          };
          if (observacoesAdmin !== null && observacoesAdmin !== undefined) {
            atualizadoObj.observacoes_admin = observacoesAdmin;
          }

          const respPost = await fetch(`${supUrl}/rest/v1/${this.TABELA}?on_conflict=id`, {
            method: 'POST',
            headers: {
              'apikey': supKey,
              'Authorization': `Bearer ${supKey}`,
              'Content-Type': 'application/json',
              'Prefer': 'resolution=merge-duplicates,return=representation'
            },
            body: JSON.stringify([atualizadoObj])
          });

          if (respPost.ok) {
            const txt = await respPost.text();
            if (!txt) {
              atualizado = true;
            } else {
              const resJson = JSON.parse(txt);
              if (Array.isArray(resJson) && resJson.length > 0 && resJson[0].status === novoStatus) {
                atualizado = true;
              }
            }
          } else {
            const errTxt = await respPost.text().catch(() => "");
            console.warn("POST upsert em atualizarStatus retornou status:", respPost.status, errTxt);
          }
        }
      } else {
        console.warn("GET em atualizarStatus retornou status:", respGet.status);
      }
    } catch (e) {
      console.warn("Falha no REST direto em atualizarStatus:", e);
    }

    if (atualizado) return true;

    // 2. Fallback via SDK SupabaseClient (GET + upsert, sem PATCH)
    if (!window.supabaseClient) return false;

    try {
      const { data: reg, error: errGet } = await window.supabaseClient
        .from(this.TABELA)
        .select("*")
        .eq("id", id)
        .limit(1);

      if (!errGet && reg && reg.length > 0) {
        const atualizadoObj = {
          ...reg[0],
          status: novoStatus,
          updated_at: new Date().toISOString()
        };
        if (observacoesAdmin !== null && observacoesAdmin !== undefined) {
          atualizadoObj.observacoes_admin = observacoesAdmin;
        }

        const { data: upserted, error: errUpsert } = await window.supabaseClient
          .from(this.TABELA)
          .upsert([atualizadoObj], { onConflict: "id" })
          .select();

        if (!errUpsert && Array.isArray(upserted) && upserted.length > 0) {
          return true;
        }
        if (errUpsert) {
          console.error("Erro no upsert de status via SDK:", errUpsert);
        }
      }
      return false;
    } catch (err) {
      console.error("Erro ao atualizar status da demanda:", err);
      return false;
    }
  },

  /**
   * Atualiza apenas a lista de itens (e totais derivados) de uma demanda existente,
   * preservando usuario_id, created_at, status, observacoes_admin e dados do solicitante.
   * Usa GET + POST ?on_conflict=id (ZERO HTTP PATCH).
   */
  async atualizarItens(id, novosItens) {
    if (!id || !Array.isArray(novosItens)) return { sucesso: false, erro: "Parâmetros inválidos." };

    const supUrl = window.SUPABASE_URL || "https://ctjntgierhsjxuwkiyzz.supabase.co";
    const supKey = window.SUPABASE_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImN0am50Z2llcmhzanh1d2tpeXp6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjkwNDA3NzQsImV4cCI6MjA4NDYxNjc3NH0.NnEUMEQkhJXV2816-h2k1ElhjmkSWJ-mYfnu_hs8CL8";

    const normalizarItensPayload = (itens, categoriaDemanda = "Consumo") => {
      return itens.map(it => {
        const qtd = Math.max(1, Math.floor(Number(it.quantidade || 1)));
        const vUnit = Number(
          it.valor_unitario !== undefined
            ? it.valor_unitario
            : (it.valor_unitario_estimado || 0)
        );
        const foraCat = Boolean(it.fora_catalogo || it.id_item === "CUSTOM");
        const catItem = it.categoria_item || (
          String(it.elemento || "").trim() === "449052"
            ? "Permanente"
            : (categoriaDemanda === "Permanente" || categoriaDemanda === "Serviços" ? categoriaDemanda : "Consumo")
        );
        return {
          id_item: it.id_item !== undefined ? it.id_item : null,
          codigo: String(it.codigo || "").trim(),
          descricao: String(it.descricao || ""),
          elemento: String(it.elemento || ""),
          desc_elemento: String(it.desc_elemento || ""),
          subelemento: String(it.subelemento || ""),
          desc_subelemento: String(it.desc_subelemento || ""),
          unidade: String(it.unidade || "UN"),
          categoria_item: catItem,
          fora_catalogo: foraCat,
          quantidade: qtd,
          valor_unitario: vUnit,
          valor_total: Number((qtd * vUnit).toFixed(2)),
          prioridade: it.prioridade || "Média",
          links: it.links || "",
          justificativa: it.justificativa || "",
          especificacoes: it.especificacoes || it.observacoes || ""
        };
      });
    };

    const montarRegistroAtualizado = (regAtual) => {
      const itensNorm = normalizarItensPayload(novosItens, regAtual.categoria || "Consumo");
      const totalDemanda = Number(
        itensNorm.reduce((acc, it) => acc + (Number(it.quantidade || 0) * Number(it.valor_unitario || 0)), 0).toFixed(2)
      );
      return {
        ...regAtual,
        itens: itensNorm,
        total_itens: itensNorm.length,
        estimativa_total: totalDemanda,
        updated_at: new Date().toISOString()
      };
    };

    // 1. Tenta REST direto via GET + POST upsert (livre de HTTP PATCH)
    try {
      const respGet = await fetch(`${supUrl}/rest/v1/${this.TABELA}?id=eq.${encodeURIComponent(id)}&limit=1`, {
        headers: {
          "apikey": supKey,
          "Authorization": `Bearer ${supKey}`
        }
      });

      if (respGet.ok) {
        const reg = await respGet.json();
        if (Array.isArray(reg) && reg.length > 0) {
          const atualizadoObj = montarRegistroAtualizado(reg[0]);
          const respPost = await fetch(`${supUrl}/rest/v1/${this.TABELA}?on_conflict=id`, {
            method: "POST",
            headers: {
              "apikey": supKey,
              "Authorization": `Bearer ${supKey}`,
              "Content-Type": "application/json",
              "Prefer": "resolution=merge-duplicates,return=representation"
            },
            body: JSON.stringify([atualizadoObj])
          });

          if (respPost.ok) {
            const txt = await respPost.text();
            if (!txt) {
              return { sucesso: true, data: atualizadoObj };
            }
            const resJson = JSON.parse(txt);
            return {
              sucesso: true,
              data: Array.isArray(resJson) && resJson.length > 0 ? resJson[0] : atualizadoObj
            };
          }
          const errTxt = await respPost.text().catch(() => "");
          console.warn("POST upsert em atualizarItens retornou status:", respPost.status, errTxt);
        }
      }
    } catch (e) {
      console.warn("Falha no REST direto em atualizarItens:", e);
    }

    // 2. Fallback via SDK SupabaseClient
    if (!window.supabaseClient) {
      return { sucesso: false, erro: "Não foi possível conectar ao Supabase." };
    }

    try {
      const { data: reg, error: errGet } = await window.supabaseClient
        .from(this.TABELA)
        .select("*")
        .eq("id", id)
        .limit(1);

      if (!errGet && reg && reg.length > 0) {
        const atualizadoObj = montarRegistroAtualizado(reg[0]);
        const { data: upserted, error: errUpsert } = await window.supabaseClient
          .from(this.TABELA)
          .upsert([atualizadoObj], { onConflict: "id" })
          .select();

        if (!errUpsert && Array.isArray(upserted) && upserted.length > 0) {
          return { sucesso: true, data: upserted[0] };
        }
        return { sucesso: false, erro: errUpsert ? errUpsert.message : "Erro ao atualizar itens." };
      }
      return { sucesso: false, erro: "Demanda não encontrada no Supabase." };
    } catch (err) {
      console.error("Erro ao atualizar itens da demanda:", err);
      return { sucesso: false, erro: err.message || "Erro inesperado." };
    }
  },

  /**
   * Verifica se uma demanda está na Lixeira (soft-delete via status = "Excluída")
   */
  isExcluida(demanda) {
    const st = (demanda && demanda.status ? String(demanda.status) : "").toLowerCase().trim();
    return st === "excluída" || st === "excluida";
  },

  /**
   * Move uma demanda para a Lixeira (status = "Excluída", preservando observacoes_admin)
   */
  async moverParaLixeira(id) {
    return await this.atualizarStatus(id, "Excluída", null);
  },

  /**
   * Restaura uma demanda da Lixeira para o status ativo "Cadastrada"
   */
  async restaurarDemanda(id) {
    return await this.atualizarStatus(id, "Cadastrada", null);
  },

  /**
   * Verifica se uma demanda está devolvida para edição pelo solicitante
   */
  isDevolvida(demanda) {
    const st = (demanda && demanda.status ? String(demanda.status) : "").toLowerCase().trim();
    return st.includes("devolvid");
  },

  /**
   * Devolve uma demanda ao solicitante com mensagem de orientação para edição
   */
  async devolverDemandaParaEdicao(id, mensagem) {
    return await this.atualizarStatus(id, "Devolvida para Edição", mensagem);
  },

  /**
   * Exclui uma demanda definitivamente no Supabase (Permitido para Administradores)
   */
  async excluirDemanda(id) {
    if (!id) return false;

    const supUrl = window.SUPABASE_URL || "https://ctjntgierhsjxuwkiyzz.supabase.co";
    const supKey = window.SUPABASE_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImN0am50Z2llcmhzanh1d2tpeXp6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjkwNDA3NzQsImV4cCI6MjA4NDYxNjc3NH0.NnEUMEQkhJXV2816-h2k1ElhjmkSWJ-mYfnu_hs8CL8";

    // 1. Tenta exclusão direta via REST nativo
    try {
      const resp = await fetch(`${supUrl}/rest/v1/${this.TABELA}?id=eq.${id}`, {
        method: 'DELETE',
        headers: {
          'apikey': supKey,
          'Authorization': `Bearer ${supKey}`
        }
      });
      if (resp.ok) {
        console.log(`✓ Demanda #${id} excluída com sucesso do Supabase via REST.`);
        return true;
      }
    } catch (e) {
      console.warn("Falha no DELETE direto REST:", e);
    }

    // 2. Fallback via cliente SDK
    if (window.supabaseClient) {
      try {
        const { error } = await window.supabaseClient
          .from(this.TABELA)
          .delete()
          .eq("id", id);

        if (!error) {
          console.log(`✓ Demanda #${id} excluída com sucesso do Supabase via SDK.`);
          return true;
        }
      } catch (err) {
        console.error("Erro ao excluir demanda do Supabase via SDK:", err);
      }
    }

    return false;
  },

  /**
   * Sincroniza apenas demandas salvas exclusivamente offline (pendente_sync === true)
   * Evita reenviar demandas em cache local que já foram excluídas no servidor.
   */
  async sincronizarDemandasLocaisParaNuvem() {
    try {
      const localStr = localStorage.getItem("solicitacoes_iad");
      if (!localStr) return;
      const locais = JSON.parse(localStr);
      if (!Array.isArray(locais) || locais.length === 0) return;

      const pendentes = locais.filter(loc => loc && loc.pendente_sync === true);
      if (pendentes.length === 0) return;

      // Busca IDs existentes no Supabase
      const existentes = await this.listarDemandas();
      if (existentes === null) return; // Supabase offline, não faz nada

      let sincronizadas = 0;
      let alterouCache = false;
      for (const loc of pendentes) {
        const jaExiste = existentes.some(e =>
          (e.nome_solicitante === loc.nome_solicitante && e.siape === loc.siape && e.justificativa === loc.justificativa)
        );

        if (jaExiste) {
          loc.pendente_sync = false;
          alterouCache = true;
          continue;
        }

        if (loc.nome_solicitante && Array.isArray(loc.itens) && loc.itens.length > 0) {
          const dadosMigracao = {
            solicitante: {
              nome: loc.nome_solicitante,
              setor: loc.setor_solicitante,
              siape: loc.siape,
              email: loc.email,
              categoria: loc.categoria || "Consumo",
              justificativa: loc.justificativa || "Demanda migrada do armazenamento local"
            },
            itens: loc.itens.map(it => ({
              codigo: it.codigo,
              descricao: it.descricao,
              elemento: it.elemento,
              desc_elemento: it.desc_elemento,
              subelemento: it.subelemento,
              desc_subelemento: it.desc_subelemento,
              unidade: it.unidade,
              categoria_item: it.categoria_item || '',
              fora_catalogo: Boolean(it.fora_catalogo),
              quantidade: it.quantidade,
              valor_unitario: it.valor_unitario || it.valor_unitario_estimado || 0,
              prioridade: it.prioridade || 'Média',
              links: it.links || '',
              justificativa: it.justificativa || '',
              especificacoes: it.especificacoes || it.observacoes || ''
            }))
          };
          const res = await this.salvarDemanda(dadosMigracao);
          if (res && res.sucesso) {
            loc.pendente_sync = false;
            alterouCache = true;
            sincronizadas++;
          }
        }
      }

      if (alterouCache) {
        localStorage.setItem("solicitacoes_iad", JSON.stringify(locais));
      }

      if (sincronizadas > 0) {
        console.log(`✓ ${sincronizadas} demandas locais foram sincronizadas com a nuvem (Supabase)!`);
        if (typeof mostrarToast === "function") {
          mostrarToast(`✓ ${sincronizadas} demandas que estavam salvas localmente foram sincronizadas com a nuvem!`, "success");
        }
      }
    } catch (e) {
      console.warn("Aviso na sincronização de demandas locais:", e);
    }
  },

  /**
   * Atualiza automaticamente os dados cadastrais do solicitante (nome, e-mail, SIAPE, setor)
   * em todas as suas demandas já registradas no Supabase (GET + POST upsert, sem PATCH).
   */
  async sincronizarDadosSolicitanteNasDemandas(dadosUsuario) {
    if (!dadosUsuario) return { sucesso: false, atualizadas: 0 };

    const supUrl = window.SUPABASE_URL || "https://ctjntgierhsjxuwkiyzz.supabase.co";
    const supKey = window.SUPABASE_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImN0am50Z2llcmhzanh1d2tpeXp6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjkwNDA3NzQsImV4cCI6MjA4NDYxNjc3NH0.NnEUMEQkhJXV2816-h2k1ElhjmkSWJ-mYfnu_hs8CL8";

    const usuarioId = dadosUsuario.usuarioId ? String(dadosUsuario.usuarioId).trim() : "";
    const emailAnt = (dadosUsuario.emailAnterior || "").toLowerCase().trim();
    const siapeAnt = String(dadosUsuario.siapeAnterior || "").trim();
    const nomeNovo = String(dadosUsuario.nome || "").trim();
    const emailNovo = (dadosUsuario.email || "").toLowerCase().trim();
    const siapeNovo = String(dadosUsuario.siape || "").trim();
    const setorNovo = String(dadosUsuario.setor || "").trim();

    const todas = await this.listarDemandas();
    if (!Array.isArray(todas)) {
      return { sucesso: false, atualizadas: 0 };
    }

    const agora = new Date().toISOString();
    const paraAtualizar = [];

    for (const d of todas) {
      const dUid = d.usuario_id ? String(d.usuario_id).trim() : "";
      const dEmail = (d.email || "").toLowerCase().trim();
      const dSiape = String(d.siape || "").trim();

      const pertence = Boolean(
        (usuarioId && dUid && dUid === usuarioId) ||
        (emailAnt && dEmail && dEmail === emailAnt) ||
        (emailNovo && dEmail && dEmail === emailNovo) ||
        (siapeAnt && dSiape && dSiape === siapeAnt) ||
        (siapeNovo && dSiape && dSiape === siapeNovo)
      );

      if (!pertence) continue;

      const mudou =
        (nomeNovo && String(d.nome_solicitante || "").trim() !== nomeNovo) ||
        (emailNovo && dEmail !== emailNovo) ||
        (siapeNovo && dSiape !== siapeNovo) ||
        (setorNovo && String(d.setor_solicitante || "").trim() !== setorNovo);

      if (mudou) {
        paraAtualizar.push({
          ...d,
          nome_solicitante: nomeNovo || d.nome_solicitante,
          email: emailNovo || d.email,
          siape: siapeNovo || d.siape,
          setor_solicitante: setorNovo || d.setor_solicitante,
          updated_at: agora
        });
      }
    }

    if (paraAtualizar.length === 0) {
      return { sucesso: true, atualizadas: 0 };
    }

    let atualizou = false;
    try {
      const resp = await fetch(`${supUrl}/rest/v1/${this.TABELA}?on_conflict=id`, {
        method: "POST",
        headers: {
          "apikey": supKey,
          "Authorization": `Bearer ${supKey}`,
          "Content-Type": "application/json",
          "Prefer": "resolution=merge-duplicates,return=representation"
        },
        body: JSON.stringify(paraAtualizar)
      });
      if (resp.ok) {
        atualizou = true;
      } else {
        const errTxt = await resp.text().catch(() => "");
        console.warn("POST upsert em sincronizarDadosSolicitanteNasDemandas retornou:", resp.status, errTxt);
      }
    } catch (e) {
      console.warn("Falha REST em sincronizarDadosSolicitanteNasDemandas:", e);
    }

    if (!atualizou && window.supabaseClient) {
      try {
        const { error } = await window.supabaseClient
          .from(this.TABELA)
          .upsert(paraAtualizar, { onConflict: "id" })
          .select();
        if (!error) {
          atualizou = true;
        }
      } catch (e) {
        console.error("Fallback SDK em sincronizarDadosSolicitanteNasDemandas falhou:", e);
      }
    }

    return {
      sucesso: atualizou,
      atualizadas: atualizou ? paraAtualizar.length : 0
    };
  }
};

// Exportação explícita para escopo global do navegador
if (typeof window !== "undefined") {
  window.demandasSupabase = demandasSupabase;
}
