/**
 * Google Apps Script - Web App de Notificação de Demandas DFD
 * DESTINATÁRIO EXCLUSIVO: suprimentos.iad@ufjf.br
 * (Nenhum outro e-mail em cópia, nem Secretaria, nem Felipe, nem Josué, nem Xandó)
 * 
 * ============================================================================
 * COMO ATIVAR A PERMISSÃO E IMPLANTAR NO GOOGLE APPS SCRIPT (script.google.com):
 * ============================================================================
 * 1. Acesse https://script.google.com com sua conta @ufjf.br
 * 2. Abra o projeto do script de envio
 * 3. Substitua TODO o código do arquivo 'Code.gs' por este código abaixo
 * 4. Salve (Ctrl + S ou ícone de disquete)
 * 
 * 5. ATIVAÇÃO DA PERMISSÃO DO GMAIL (OBRIGATÓRIO FAZER UMA VEZ):
 *    - Na barra superior do editor, clique no menu suspenso de funções (onde diz 'doPost' ou 'doGet')
 *    - Selecione a função: 'testarPermissao'
 *    - Clique no botão 'Executar' (ao lado do menu suspenso)
 *    - O Google exibirá a janela: "Autorização necessária"
 *    - Clique em "Revisar permissões" -> escolha sua conta (felipe.braga@ufjf.br)
 *    - Se aparecer a tela "O Google não verificou este app", clique em "Avançado" -> "Acessar (não seguro)" -> "Permitir"
 *    - Pronto! Você verá a mensagem "Execução concluída" e receberá um e-mail teste em suprimentos.iad@ufjf.br!
 * 
 * 6. ATUALIZAR A IMPLANTAÇÃO:
 *    - Clique em "Implantar" (canto superior direito) > "Gerenciar implantações"
 *    - Clique no ícone de lápis (Editar) na versão ativa
 *    - No campo Versão, selecione "Nova versão"
 *    - Executar como: "Eu (felipe.braga@ufjf.br)"
 *    - Quem pode acessar: "Qualquer pessoa"
 *    - Clique no botão azul "Implantar"
 * 
 * 7. TESTAR CONECTIVIDADE COM O PAINEL DE PREÇOS (COMPRAS.GOV.BR):
 *    - No menu suspenso de funções, selecione 'testarPesquisaPreco' e clique em 'Executar'
 *    - Autorize acesso externo se solicitado e confira nos logs: HTTP 200 e totalRegistros
 */

// FUNÇÃO PARA ATIVAR A PERMISSÃO DO GMAIL NO GOOGLE APPS SCRIPT
function testarPermissao() {
  var destinatario = "suprimentos.iad@ufjf.br";
  var assunto = "✓ Teste de Permissão do Sistema DFD — IAD/UFJF";
  var corpoTexto = "A permissão do Google Apps Script para envio de e-mails foi autorizada com sucesso!";
  var htmlTeste = '<div style="font-family: Arial, sans-serif; padding: 20px; border: 1px solid #e5e7eb; border-radius: 8px;">'
    + '<h2 style="color: #1e40af; margin-top: 0;">✓ Permissão Autorizada com Sucesso!</h2>'
    + '<p>O Google Apps Script agora tem permissão para enviar os e-mails com <strong>tabelas e formatação HTML</strong> automaticamente para <strong>suprimentos.iad@ufjf.br</strong>.</p>'
    + '</div>';

  GmailApp.sendEmail(destinatario, assunto, corpoTexto, {
    name: "Sistema DFD — Teste de Permissão",
    htmlBody: htmlTeste
  });

  Logger.log("Permissão concedida com sucesso! E-mail de teste enviado para " + destinatario);
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return ContentService.createTextOutput(JSON.stringify({ status: "error", message: "Sem dados recebidos." }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    var dados = JSON.parse(e.postData.contents);

    // DESTINATÁRIO EXCLUSIVO: Apenas suprimentos.iad@ufjf.br (sem CC, sem cópia para secretaria, felipe, josué ou xandó)
    var destinatario = "suprimentos.iad@ufjf.br";

    var emailDemandante = (dados.email || dados.remetente || "").trim();
    var nomeDemandante = (dados.nome || "Solicitante IAD").trim();
    var setorDemandante = (dados.setor || "Setor IAD").trim();
    var demandaId = dados.id ? (" #" + dados.id) : "";

    var assunto = "Solicitação de Demanda de Materiais" + demandaId + " — IAD/UFJF";
    var corpoTexto = dados.corpoTexto || "Demanda cadastrada no Sistema DFD.";
    var corpoHtml = dados.corpoHtml || gerarHtmlEmail(dados);

    // Opções de envio: APENAS o destinatário principal, SEM CC e SEM BCC
    var options = {
      name: nomeDemandante + " via Sistema DFD",
      replyTo: emailDemandante || destinatario,
      htmlBody: corpoHtml
    };

    // Envio exclusivo para suprimentos.iad@ufjf.br
    GmailApp.sendEmail(destinatario, assunto, corpoTexto, options);

    return ContentService.createTextOutput(JSON.stringify({
      status: "success",
      destinatario: destinatario,
      replyTo: emailDemandante
    })).setMimeType(ContentService.MimeType.JSON);

  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "error",
      message: err.toString()
    })).setMimeType(ContentService.MimeType.JSON);
  }
}

// Gerador do formato de texto e tabela limpo que o usuário aprovou
function gerarHtmlEmail(dados) {
  var itens = dados.itens || [];
  var totalGeral = dados.totalGeral || "R$ 0,00";

  var html = '<div style="font-family: Arial, Helvetica, sans-serif; max-width: 680px; margin: 0 auto; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 8px; padding: 24px 28px; color: #1f2937;">';
  html += '<h2 style="color: #1e40af; font-size: 19px; font-weight: 700; margin: 0 0 10px 0;">Solicitação de Demanda de Materiais — IAD/UFJF</h2>';
  html += '<div style="height: 2px; background-color: #1e40af; margin-bottom: 20px;"></div>';

  html += '<p style="margin: 6px 0; font-size: 13.5px;"><strong>Solicitante:</strong> ' + (dados.nome || '-') + '</p>';
  html += '<p style="margin: 6px 0; font-size: 13.5px;"><strong>Setor / Departamento:</strong> ' + (dados.setor || '-') + '</p>';
  html += '<p style="margin: 6px 0; font-size: 13.5px;"><strong>SIAPE:</strong> ' + (dados.siape || '-') + '</p>';
  html += '<p style="margin: 6px 0; font-size: 13.5px;"><strong>E-mail Institucional:</strong> <a href="mailto:' + (dados.email || '') + '" style="color: #2563eb; text-decoration: underline;">' + (dados.email || '-') + '</a></p>';
  html += '<p style="margin: 6px 0; font-size: 13.5px;"><strong>Categoria:</strong> ' + (dados.categoria || 'Consumo') + '</p>';
  html += '<p style="margin: 6px 0; font-size: 13.5px;"><strong>Justificativa Geral:</strong> ' + (dados.justificativa || 'Não informada') + '</p>';

  html += '<p style="margin: 22px 0 10px 0; font-size: 14px; font-weight: 700; color: #111827;">Materiais Demandados:</p>';

  html += '<table style="width: 100%; border-collapse: collapse; font-size: 12.5px; text-align: left; margin-bottom: 20px;">';
  html += '<thead><tr style="border-bottom: 2px solid #e5e7eb; color: #374151;">';
  html += '<th style="padding: 8px 6px; text-align: center; width: 30px;">#</th>';
  html += '<th style="padding: 8px 6px; width: 75px;">Código</th>';
  html += '<th style="padding: 8px 6px; width: 85px;">Tipo</th>';
  html += '<th style="padding: 8px 6px;">Descrição</th>';
  html += '<th style="padding: 8px 6px; text-align: center; width: 85px;">Prioridade</th>';
  html += '<th style="padding: 8px 6px; text-align: center; width: 75px;">Qtd</th>';
  html += '<th style="padding: 8px 6px; text-align: right; width: 95px;">Preço Médio</th>';
  html += '<th style="padding: 8px 6px; text-align: right; width: 95px;">Total</th>';
  html += '</tr></thead><tbody>';

  for (var i = 0; i < itens.length; i++) {
    var it = itens[i];
    var qtd = it.quantidade || 1;
    var un = it.unidade || it.unidade_medida || 'UN';
    var tipoItem = it.categoria_item || dados.categoria || 'Consumo';
    var vUnit = it.valor_unitario !== undefined ? it.valor_unitario : (it.valor_unitario_estimado || 0);
    var vTot = it.valor_total !== undefined ? it.valor_total : (qtd * vUnit);

    html += '<tr style="border-bottom: 1px solid #f3f4f6;">';
    html += '<td style="padding: 9px 6px; text-align: center; color: #6b7280;">' + (i + 1) + '</td>';
    html += '<td style="padding: 9px 6px; font-family: monospace;">' + (it.codigo || '-') + '</td>';
    html += '<td style="padding: 9px 6px; font-weight: 600; color: #374151;">' + tipoItem + '</td>';
    html += '<td style="padding: 9px 6px; font-weight: 600; color: #111827;">' + (it.descricao || 'Item') + '</td>';
    html += '<td style="padding: 9px 6px; text-align: center;">' + (it.prioridade || 'Média') + '</td>';
    html += '<td style="padding: 9px 6px; text-align: center; font-weight: 600;">' + qtd + ' ' + un + '</td>';
    html += '<td style="padding: 9px 6px; text-align: right; color: #4b5563;">R$ ' + Number(vUnit).toFixed(2).replace('.', ',') + '</td>';
    html += '<td style="padding: 9px 6px; text-align: right; font-weight: 700; color: #1e40af;">R$ ' + Number(vTot).toFixed(2).replace('.', ',') + '</td>';
    html += '</tr>';
  }

  html += '</tbody></table>';

  html += '<div style="text-align: right; margin-top: 15px; font-size: 14px; color: #111827;">';
  html += '<strong>Estimativa Total da Demanda: </strong>';
  html += '<span style="font-size: 17px; font-weight: 800; color: #1e40af; margin-left: 6px;">' + totalGeral + '</span>';
  html += '</div>';

  html += '</div>';
  return html;
}

function _resolverEndpointCompras(params) {
  var action = String((params && params.action) || "").trim();
  var baseUrl = "https://dadosabertos.compras.gov.br";
  var path = "";
  var allowedKeys = [];
  var maxPage = 500;

  if (action === "pesquisa_material") {
    path = "/modulo-pesquisa-preco/1_consultarMaterial";
    allowedKeys = [
      "tipo",
      "codigo",
      "dataCompraInicio",
      "dataCompraFim",
      "estado",
      "esfera",
      "poder",
      "codigoUasg",
      "tamanhoPagina",
      "pagina"
    ];
  } else if (action === "pesquisa_servico") {
    path = "/modulo-pesquisa-preco/3_consultarServico";
    allowedKeys = [
      "codigoItemCatalogo",
      "dataCompraInicio",
      "dataCompraFim",
      "estado",
      "esfera",
      "poder",
      "codigoUasg",
      "tamanhoPagina",
      "pagina"
    ];
  } else if (action === "buscar_catmat") {
    path = "/modulo-material/4_consultarItemMaterial";
    allowedKeys = ["codigoItem", "descricaoItem", "codigoPdm", "tamanhoPagina", "pagina"];
    maxPage = 100;
  } else if (action === "buscar_catser") {
    path = "/modulo-servico/6_consultarItemServico";
    allowedKeys = ["codigoServico", "descricaoServico", "tamanhoPagina", "pagina"];
    maxPage = 100;
  } else {
    return { error: "Ação não permitida." };
  }

  var qsParts = [];
  for (var i = 0; i < allowedKeys.length; i++) {
    var k = allowedKeys[i];
    if (params[k] === undefined || params[k] === null) continue;
    var val = String(params[k]).trim();
    if (!val) continue;

    if (k === "tipo" && val !== "codigoItemCatalogo" && val !== "codigoPdm") {
      return { error: "Parâmetro 'tipo' inválido." };
    }
    if (k === "tamanhoPagina") {
      var nSize = parseInt(val, 10);
      if (isNaN(nSize) || nSize < 10) nSize = 10;
      if (nSize > maxPage) nSize = maxPage;
      val = String(nSize);
    }
    if (k === "pagina") {
      var nPage = parseInt(val, 10);
      val = String(isNaN(nPage) || nPage < 1 ? 1 : nPage);
    }
    qsParts.push(encodeURIComponent(k) + "=" + encodeURIComponent(val));
  }

  return {
    url: baseUrl + path + (qsParts.length > 0 ? "?" + qsParts.join("&") : "")
  };
}

function testarPesquisaPreco() {
  var target = _resolverEndpointCompras({
    action: "pesquisa_material",
    tipo: "codigoItemCatalogo",
    codigo: "432816",
    tamanhoPagina: "10",
    pagina: "1"
  });
  var resp = UrlFetchApp.fetch(target.url, {
    method: "get",
    muteHttpExceptions: true,
    headers: { "Accept": "application/json" }
  });
  var code = resp.getResponseCode();
  var text = resp.getContentText();
  var total = null;
  try {
    var parsed = JSON.parse(text);
    total = parsed.totalRegistros;
  } catch (e) {}
  Logger.log("HTTP " + code + " | totalRegistros=" + total + " | bytes=" + (text ? text.length : 0));
  return { httpStatus: code, totalRegistros: total };
}

function doGet(e) {
  var params = (e && e.parameter) ? e.parameter : {};
  if (!params.action) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "online",
      servico: "Sistema DFD IAD/UFJF",
      destinatario: "suprimentos.iad@ufjf.br",
      pesquisaPrecoDisponivel: true
    })).setMimeType(ContentService.MimeType.JSON);
  }

  var resolved = _resolverEndpointCompras(params);
  if (resolved.error) {
    return ContentService.createTextOutput(JSON.stringify({
      ok: false,
      status: "error",
      message: resolved.error
    })).setMimeType(ContentService.MimeType.JSON);
  }

  try {
    var resp = UrlFetchApp.fetch(resolved.url, {
      method: "get",
      muteHttpExceptions: true,
      headers: { "Accept": "application/json" }
    });
    var code = resp.getResponseCode();
    var bodyText = resp.getContentText() || "";
    var parsedData = null;
    try {
      parsedData = JSON.parse(bodyText);
    } catch (parseErr) {
      parsedData = { raw: bodyText.slice(0, 500) };
    }

    return ContentService.createTextOutput(JSON.stringify({
      ok: code >= 200 && code < 300,
      httpStatus: code,
      data: parsedData
    })).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({
      ok: false,
      status: "error",
      message: err.toString()
    })).setMimeType(ContentService.MimeType.JSON);
  }
}
