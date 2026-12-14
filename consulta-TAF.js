/* ==========================================================================
   Consulta TAF · BPMRv — lógica da página (somente consulta)
   Ordem: configuração → estado → utilitários → Firebase → dados → renderização
   → navegação/filtros → impressão → eventos → inicialização
   ========================================================================== */
(() => {
  'use strict';

  /* ═════ Configuração ═════ */
  const FIREBASE_CONFIG = {
    apiKey: "AIzaSyADdSGtfpY21SNo7xjJlXAu9rSLrjeBW2g",
    authDomain: "taf-bpmrv.firebaseapp.com",
    projectId: "taf-bpmrv",
    storageBucket: "taf-bpmrv.firebasestorage.app",
    messagingSenderId: "720035659679",
    appId: "1:720035659679:web:78848a1d6c29b8c5f6c7aa"
  };
  const APP_NAME = 'taf_consulta_chefia_bpmrv';
  const SDK_BASE = 'https://www.gstatic.com/firebasejs/10.12.2';

  const COL = {
    atas: 'taf_bpmrv_atas',
    lancamentos: 'taf_bpmrv_ata_lancamentos',
    efetivo: 'taf_bpmrv_efetivo',
    bops: 'taf_bpmrv_controle_bops'
  };

  const UNIDADE = 'BATALHÃO DE POLÍCIA MILITAR RODOVIÁRIA - BPMRV';

  const BASES_OP = [
    { id: 'bop_amambai',        nome: 'BOp Amambai',        regiao: 'Amambai - MS' },
    { id: 'bop_angelica',       nome: 'BOp Angélica',       regiao: 'Angélica - MS' },
    { id: 'bop_bonito',         nome: 'BOp Bonito',         regiao: 'Bonito - MS' },
    { id: 'bop_chap_do_sul',    nome: 'BOp Chap. do Sul',   regiao: 'Chapadão do Sul - MS' },
    { id: 'bop_dourados',       nome: 'BOp Dourados',       regiao: 'Dourados - MS' },
    { id: 'bop_maracaju',       nome: 'BOp Maracaju',       regiao: 'Maracaju - MS' },
    { id: 'bop_nova_andradina', nome: 'BOp Nova Andradina', regiao: 'Nova Andradina - MS' },
    { id: 'bop_paranaiba',      nome: 'BOp Paranaíba',      regiao: 'Paranaíba - MS' },
    { id: 'bop_ponta_pora',     nome: 'BOp Ponta Porã',     regiao: 'Ponta Porã - MS' },
    { id: 'bop_sede',           nome: 'BOp Sede',           regiao: 'Campo Grande - MS' },
    { id: 'bop_tres_lagoas',    nome: 'BOp Três Lagoas',    regiao: 'Três Lagoas - MS' },
    { id: 'tor',                nome: 'TOR',                regiao: 'Campo Grande - MS' }
  ];

  const RANK_POSTO = {
    CELPM: 1, CEL: 1, TCPM: 2, TC: 2, MAJPM: 3, MAJ: 3,
    CAPPM: 4, CAP: 4, '1TENPM': 5, '1TEN': 5, '2TENPM': 6, '2TEN': 6,
    ASPOFPM: 7, ASP: 7, STPM: 8, ST: 8, '1SGTPM': 9, '1SGT': 9,
    '2SGTPM': 10, '2SGT': 10, '3SGTPM': 11, '3SGT': 11, CBPM: 12, CB: 12,
    SDPM: 13, SD: 13, ALSDPM: 14, ALSD: 14
  };

  const INTERVALO_REFRESH_MS = 10 * 60 * 1000;
  const FAIXAS = ['Até 25', '26 a 30', '31 a 35', '36 a 40', '41 a 45', '46 a 50', 'Acima de 51'];
  const VIEWS = ['resumo', 'avaliados', 'ausencias', 'pendentes', 'bops'];

  /* ═════ Estado ═════ */
  const filtrosPadrao = () => ({ busca: '', status: 'ALL', sexo: 'ALL', faixa: 'ALL' });

  const state = {
    db: null,
    carregado: false,
    ultimaCarga: 0,
    carregando: false,
    atas: [],
    lancPorAta: new Map(),
    efetivo: [],
    bops: {},
    ataId: '',
    view: 'resumo',
    filtros: filtrosPadrao(),
    filtroBop: 'ALL'
  };
  const derivados = new Map();

  /* ═════ Utilitários ═════ */
  const $ = id => document.getElementById(id);
  const $$ = (sel, raiz = document) => Array.from(raiz.querySelectorAll(sel));

  const esc = valor => String(valor ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const norm = valor => String(valor ?? '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

  const fmtPt = (num, casas = 1) => {
    const v = Number.isFinite(Number(num)) ? Number(num) : 0;
    return v.toFixed(casas).replace('.', ',');
  };

  const fmtDataBR = iso => {
    if (!iso) return '—';
    const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso);
  };

  const pad2 = n => String(n).padStart(2, '0');
  const vazio = v => v === null || v === undefined || v === '';
  const nomeCompleto = (posto, nome) => `${posto ? posto + ' ' : ''}${nome || ''}`.trim();

  const postoRank = posto => RANK_POSTO[String(posto || '').toUpperCase().replace(/[^A-Z0-9]/g, '')] ?? 999;

  const compareSenioridade = (a, b) => {
    const diff = postoRank(a.posto || a.postoGraduacao) - postoRank(b.posto || b.postoGraduacao);
    return diff || String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR');
  };

  const periodoPeso = periodo => (periodo === 'NOVEMBRO/DEZEMBRO' ? 2 : 1);

  const ordemAtas = (a, b) => {
    if (a.status === 'ATIVA' && b.status !== 'ATIVA') return -1;
    if (b.status === 'ATIVA' && a.status !== 'ATIVA') return 1;
    const ano = Number(b.ano || 0) - Number(a.ano || 0);
    return ano || periodoPeso(b.periodo) - periodoPeso(a.periodo);
  };

  const limparNomeDup = valor => norm(valor)
    .replace(/\b(cel|tc|maj|cap|1ten|2ten|asp|st|1sgt|2sgt|3sgt|sgt|cb|sd|al|pm)\b/g, ' ')
    .replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

  const sobrenome = nome => nome.slice(nome.lastIndexOf(' ') + 1);

  const nomesIguaisEstrito = (a, b) => {
    if (!a || !b) return false;
    if (a === b) return true;
    const tA = a.split(' ').filter(Boolean);
    const tB = b.split(' ').filter(Boolean);
    if (tA.length < 2 || tB.length < 2) return false;
    if (tA[tA.length - 1] !== tB[tB.length - 1]) return false;
    const fA = tA[0], fB = tB[0];
    if (/^[a-z]$/.test(fA) && !/^[a-z]$/.test(fB)) return fB.startsWith(fA);
    if (/^[a-z]$/.test(fB) && !/^[a-z]$/.test(fA)) return fA.startsWith(fB);
    return fA === fB;
  };

  const setText = (id, texto) => { const el = $(id); if (el) el.textContent = texto; };

  const debounce = (fn, ms) => {
    let t;
    return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
  };

  /* ═════ Firebase (carregado sob demanda) ═════ */
  let sdkPromise = null;
  function carregarSdk() {
    if (!sdkPromise) {
      sdkPromise = Promise.all([
        import(`${SDK_BASE}/firebase-app.js`),
        import(`${SDK_BASE}/firebase-firestore-lite.js`)
      ]).then(([app, fs]) => ({ ...app, ...fs }));
      sdkPromise.catch(() => { sdkPromise = null; });
    }
    return sdkPromise;
  }

  function obterDb(sdk) {
    if (!state.db) {
      const app = sdk.getApps().find(a => a.name === APP_NAME) || sdk.initializeApp(FIREBASE_CONFIG, APP_NAME);
      state.db = sdk.getFirestore(app);
    }
    return state.db;
  }

  const docParaObjeto = d => ({ id: d.id, ...d.data() });

  /* ═════ Status e avisos ═════ */
  function setStatus(estado, texto) {
    $('status-dot').dataset.state = estado;
    setText('status-texto', texto);
  }

  function mostrarAviso(texto) {
    setText('aviso-texto', texto);
    $('aviso').hidden = false;
  }

  /* ═════ Carregamento de dados ═════ */
  async function carregarDados() {
    if (state.carregando) return;
    state.carregando = true;
    $('btn-atualizar').setAttribute('aria-busy', 'true');
    $('aviso').hidden = true;
    setStatus('loading', 'BPMRv · Atualizando dados…');

    try {
      const sdk = await carregarSdk();
      const db = obterDb(sdk);
      const ler = nome => sdk.getDocs(sdk.collection(db, nome));

      const [sAtas, sLanc, sEf, sBops] = await Promise.all([
        ler(COL.atas), ler(COL.lancamentos), ler(COL.efetivo), ler(COL.bops)
      ]);

      state.atas = sAtas.docs.map(docParaObjeto);
      state.efetivo = sEf.docs.map(docParaObjeto);

      state.lancPorAta = new Map();
      sLanc.docs.forEach(d => {
        const lanc = docParaObjeto(d);
        const chave = String(lanc.ataId || '').trim();
        if (!state.lancPorAta.has(chave)) state.lancPorAta.set(chave, []);
        state.lancPorAta.get(chave).push(lanc);
      });

      const bops = {};
      sBops.forEach(doc => {
        const data = doc.data();
        if (data && data.marcada) bops[doc.id] = { marcada: true, dataHora: data.dataHora || '' };
      });
      state.bops = bops;

      derivados.clear();
      state.carregado = true;
      state.ultimaCarga = Date.now();

      if (!state.ataId || !state.atas.some(a => a.id === state.ataId)) state.ataId = escolherAtaPadrao();

      renderSeletor();
      renderAta();
      renderBops();

      const hora = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      setStatus('ok', `BPMRv · Sincronizado às ${hora}`);
    } catch (err) {
      console.error('Erro ao carregar dados de consulta:', err);
      setStatus('error', 'BPMRv · Sem conexão');
      mostrarAviso(state.carregado
        ? 'Não foi possível atualizar. Os dados exibidos podem estar desatualizados.'
        : 'Não foi possível carregar os dados. Verifique sua conexão e tente novamente.');
      if (!state.carregado) {
        $('ata-meta-box').innerHTML = '<p class="empty"><b>Dados indisponíveis</b>Use “Tentar novamente” quando a conexão voltar.</p>';
      }
    } finally {
      state.carregando = false;
      $('btn-atualizar').removeAttribute('aria-busy');
    }
  }

  /* ═════ Seleção da Ata ═════ */
  function ataDaUrl() {
    try {
      const p = new URLSearchParams(window.location.search);
      return (p.get('ata') || p.get('ataId') || p.get('id') || '').trim();
    } catch (e) { return ''; }
  }

  function escolherAtaPadrao() {
    const doUrl = ataDaUrl();
    if (doUrl && state.atas.some(a => a.id === doUrl)) return doUrl;
    const ativa = state.atas.find(a => a.status === 'ATIVA');
    if (ativa) return ativa.id;
    return state.atas.slice().sort(ordemAtas)[0]?.id || '';
  }

  function rotuloAta(a) {
    return `TAF · ${a.periodo || ''} ${a.ano || ''}`.trim();
  }

  function renderSeletor() {
    const sel = $('seletor-ata');
    if (!state.atas.length) {
      sel.innerHTML = '<option value="">Nenhuma Ata encontrada</option>';
      return;
    }
    sel.innerHTML = state.atas.slice().sort(ordemAtas).map(a =>
      `<option value="${esc(a.id)}">${esc(rotuloAta(a))} (${a.status === 'ATIVA' ? 'em andamento' : 'encerrada'})</option>`
    ).join('');
    sel.value = state.ataId;
  }

  function sincronizarUrl() {
    try {
      const url = new URL(window.location.href);
      if (state.ataId) url.searchParams.set('ata', state.ataId);
      history.replaceState(null, '', url);
    } catch (e) { /* ambiente sem History API */ }
  }

  /* ═════ Cálculos por Ata (com cache) ═════ */
  function calcularPendentes(regs) {
    if (!state.efetivo.length) return [];
    const mats = new Set();
    const nomesPorSobrenome = new Map();
    regs.forEach(r => {
      const bruto = String(r.re || r.mat || '');
      const dig = bruto.replace(/\D+/g, '');
      const raw = bruto.trim().toLowerCase();
      if (dig) mats.add(dig);
      if (raw) mats.add(raw);
      const nome = limparNomeDup(r.nome || '');
      if (nome) {
        const chave = sobrenome(nome);
        if (!nomesPorSobrenome.has(chave)) nomesPorSobrenome.set(chave, []);
        nomesPorSobrenome.get(chave).push(nome);
      }
    });

    return state.efetivo.filter(p => {
      const bruto = String(p.matricula || '');
      const dig = bruto.replace(/\D+/g, '');
      const raw = bruto.trim().toLowerCase();
      if ((dig && mats.has(dig)) || (raw && mats.has(raw))) return false;
      const nome = limparNomeDup(p.nome || '');
      const candidatos = nome ? nomesPorSobrenome.get(sobrenome(nome)) : null;
      return !(candidatos && candidatos.some(n => nomesIguaisEstrito(nome, n)));
    }).sort(compareSenioridade);
  }

  function derivar(ataId) {
    if (derivados.has(ataId)) return derivados.get(ataId);

    const regs = state.lancPorAta.get(ataId) || [];
    const avaliados = [], naoAval = [], ausentes = [];
    regs.forEach(r => {
      if (r.situacaoTaf === 'NAO_AVALIADO') naoAval.push(r);
      else if (r.situacaoTaf === 'AUSENTE') ausentes.push(r);
      else avaliados.push(r);
    });
    avaliados.sort(compareSenioridade);
    naoAval.sort(compareSenioridade);
    ausentes.sort(compareSenioridade);

    const pendentes = calcularPendentes(regs);
    const masc = avaliados.filter(r => r.sexo === 'Masculino').length;
    const aptos = avaliados.filter(r => Boolean(r.isApto)).length;

    const d = {
      avaliados: avaliados.map(r => ({ r, busca: norm(`${r.posto || ''} ${r.nome || ''} ${r.re || ''} ${r.mat || ''}`) })),
      naoAval,
      ausentes,
      pendentes,
      kpi: {
        avaliados: avaliados.length,
        masc,
        fem: avaliados.length - masc,
        aptos,
        inaptos: avaliados.length - aptos
      }
    };
    derivados.set(ataId, d);
    return d;
  }

  /* ═════ Renderização ═════ */
  function renderAta() {
    const ata = state.atas.find(a => a.id === state.ataId) || null;
    const d = derivar(state.ataId);
    renderMeta(ata);
    renderKpis(d);
    renderAvaliados();
    renderListaSimples('nao-avaliados', d.naoAval, r => ({
      titulo: nomeCompleto(r.posto, r.nome),
      sub: `Mat. ${(r.re || r.mat || '—').trim()}`,
      chip: `<span class="chip amber">${esc((r.parecerTexto || r.parecerTipo || 'NÃO AVALIADO').toUpperCase())}</span>`
    }), `${d.naoAval.length} registro(s)`);
    renderListaSimples('ausentes', d.ausentes, r => ({
      titulo: nomeCompleto(r.posto, r.nome),
      sub: `Mat. ${(r.re || r.mat || '—').trim()}`,
      chip: '<span class="chip rose">AUSENTE</span>'
    }), `${d.ausentes.length} registro(s)`);
    renderListaSimples('pendentes', d.pendentes, p => ({
      titulo: nomeCompleto(p.postoGraduacao, p.nome),
      sub: `Mat. ${(p.matricula || '—').trim()} · ${p.sexo || '—'}`,
      chip: '<span class="chip amber">Pendente</span>'
    }), `${d.pendentes.length} militar(es) pendente(s) de lançamento`);
    atualizarBadges(d);
  }

  function renderMeta(ata) {
    const box = $('ata-meta-box');
    if (!ata) {
      box.innerHTML = '<p class="empty"><b>Nenhuma Ata selecionada</b>Escolha uma Ata na lista acima.</p>';
      return;
    }

    const ativa = ata.status === 'ATIVA';
    const badgeStatus = ativa
      ? '<span class="badge ativa">Ata em andamento</span>'
      : `<span class="badge encerrada">Ata encerrada · Fechamento: ${esc(fmtDataBR(ata.dataFechamento))}</span>`;
    const badgeBcg = ata.bcgNumero
      ? `<span class="badge bcg">BCG Nº ${esc(ata.bcgNumero)} · ${esc(fmtDataBR(ata.bcgData))}</span>`
      : (!ativa ? '<span class="badge warn">BCG pendente</span>' : '');

    const comissao = (Array.isArray(ata.comissao) ? ata.comissao : []).slice().sort((a, b) =>
      a.funcao === 'PRESIDENTE' ? -1 : b.funcao === 'PRESIDENTE' ? 1 : postoRank(a.postoGraduacao) - postoRank(b.postoGraduacao));

    const comissaoHtml = comissao.length
      ? comissao.map(m => {
          const posto = esc((m.postoGraduacao || '').toUpperCase());
          const nome = esc((m.nome || '').toUpperCase());
          const guerra = esc((m.nomeGuerra || '').toUpperCase());
          const mat = esc((m.matricula || '').trim());
          const funcao = esc((m.funcao || '').toUpperCase());
          const nomeDestaque = guerra && nome.includes(guerra)
            ? nome.replace(guerra, `<strong>${guerra}</strong>`)
            : `${nome}${guerra ? ` (<strong>${guerra}</strong>)` : ''}`;
          return `<div class="comissao-item">${posto} ${nomeDestaque}${mat ? ` - ${mat}` : ''}${funcao ? ` – <strong>${funcao}</strong>` : ''}</div>`;
        }).join('')
      : '<div class="comissao-item"><small>Comissão não informada nesta Ata.</small></div>';

    box.innerHTML = `
      <div>
        <div class="badges">${badgeStatus}${badgeBcg}</div>
        <h2>${esc(rotuloAta(ata))}</h2>
        <small>Unidade: ${esc(ata.unidade || UNIDADE)}</small>
      </div>
      <details class="comissao">
        <summary>Comissão avaliadora${comissao.length ? ` (${comissao.length})` : ''}<svg class="ic" aria-hidden="true"><use href="#i-chevron"/></svg></summary>
        <div class="comissao-lista">${comissaoHtml}</div>
      </details>`;
  }

  function renderKpis(d) {
    const { avaliados, masc, fem, aptos, inaptos } = d.kpi;
    const naoAus = d.naoAval.length + d.ausentes.length;
    const pend = d.pendentes.length;
    const totalEf = state.efetivo.length;
    const pct = n => (avaliados ? fmtPt((n / avaliados) * 100, 1) : '0,0');

    setText('kpi-avaliados', String(avaliados));
    setText('kpi-avaliados-sub', `${masc} Masc · ${fem} Fem`);
    setText('kpi-aptos', String(aptos));
    setText('kpi-aptos-pct', `${pct(aptos)}% de aprovação`);
    setText('kpi-inaptos', String(inaptos));
    setText('kpi-inaptos-pct', `${pct(inaptos)}% dos avaliados`);
    setText('kpi-na-aus', String(naoAus));
    setText('kpi-na-aus-sub', `${d.naoAval.length} Não aval. · ${d.ausentes.length} Ausentes`);
    setText('kpi-pendentes', String(pend));
    setText('kpi-pendentes-sub', totalEf
      ? `${Math.max(0, totalEf - pend)}/${totalEf} do efetivo lançados`
      : 'Efetivo não carregado');
    setText('kpi-resumo', totalEf
      ? `${totalEf} militares no efetivo · toque em um indicador para ver a lista`
      : 'Toque em um indicador para ver a lista');

    const partes = [['s-apto', aptos, 'aptos'], ['s-inapto', inaptos, 'inaptos'], ['s-na', naoAus, 'não avaliados ou ausentes'], ['s-pend', pend, 'sem situação']];
    const dist = $('dist');
    dist.innerHTML = partes.filter(p => p[1] > 0)
      .map(p => `<span class="${p[0]}" style="flex:${p[1]} 1 0"></span>`).join('');
    dist.setAttribute('aria-label', `Situação do efetivo: ${partes.map(p => `${p[1]} ${p[2]}`).join(', ')}`);
  }

  function filtrosAtivos(f = state.filtros) {
    return Boolean(f.busca) || f.status !== 'ALL' || f.sexo !== 'ALL' || f.faixa !== 'ALL';
  }

  function renderAvaliados() {
    const d = derivar(state.ataId);
    const { busca, status, sexo, faixa } = state.filtros;
    const termo = norm(busca);

    const lista = d.avaliados.filter(({ r, busca: hay }) => {
      if (status === 'APTO' && !r.isApto) return false;
      if (status === 'INAPTO' && r.isApto) return false;
      if (sexo !== 'ALL' && r.sexo !== sexo) return false;
      if (faixa !== 'ALL' && r.faixaEtaria !== faixa) return false;
      return !termo || hay.includes(termo);
    });

    setText('avaliados-count', filtrosAtivos()
      ? `${lista.length} de ${d.avaliados.length} avaliado(s)`
      : `${d.avaliados.length} avaliado(s)`);
    $('limpar-filtros').hidden = !filtrosAtivos();

    const tbody = $('avaliados-tbody');
    const vazioEl = $('avaliados-empty');
    const tabela = $('tabela-avaliados').parentElement;

    if (!lista.length) {
      tbody.innerHTML = '';
      tabela.hidden = true;
      vazioEl.hidden = false;
      vazioEl.innerHTML = d.avaliados.length
        ? '<b>Nenhum militar encontrado</b>Ajuste a busca ou limpe os filtros para ver todos os avaliados.'
        : '<b>Nenhum militar avaliado</b>Ainda não há avaliados lançados nesta Ata.';
      return;
    }
    tabela.hidden = false;
    vazioEl.hidden = true;

    const prova = (valor, pts, unidade, rotulo) => vazio(valor)
      ? '<span class="mut">—</span>'
      : `<span class="lbl">${esc(rotulo)}</span><b class="num">${esc(valor)}${esc(unidade)}</b><span class="pts num">${fmtPt(pts, 1)} pts</span>`;

    tbody.innerHTML = lista.map(({ r }, i) => {
      const p = r.pontuacoes || {};
      const idade = vazio(r.idade) ? '—' : `${esc(r.idade)} anos`;
      const modalidade = r.modalidadeBraco === 'barra' ? 'Barra fixa' : 'Apoio';
      return `
        <tr class="${r.isApto ? '' : 'is-inapto'}">
          <td class="c num mut col-ord">${pad2(i + 1)}</td>
          <td class="col-mil"><b>${esc(nomeCompleto(r.posto, r.nome))}</b><small>Mat. ${esc((r.re || r.mat || '—').trim())}</small></td>
          <td class="col-per"><span class="chip">${esc(r.sexo || '—')}</span><small>${idade} · ${esc(r.faixaEtaria || '—')}</small></td>
          <td class="c col-prova">${prova(r.bracoValor, p.braco ?? 0, ' rep.', modalidade)}</td>
          <td class="c col-prova">${prova(r.abdominal, p.abdominal ?? 0, ' rep.', 'Abdominal')}</td>
          <td class="c col-prova">${prova(r.corrida, p.corrida ?? 0, 'm', 'Corrida')}</td>
          <td class="c num col-sum" data-label="Soma">${fmtPt(r.somaNotas, 1)}</td>
          <td class="c num col-sum" data-label="Média"><b>${fmtPt(r.mediaFinal, 2)}</b></td>
          <td class="c col-par"><span class="st ${r.isApto ? 'ok' : 'no'}">${esc(r.statusLabel || (r.isApto ? 'APTO' : 'INAPTO'))}</span></td>
        </tr>`;
    }).join('');
  }

  function renderListaSimples(prefixo, itens, mapear, contagem) {
    setText(`${prefixo}-count`, contagem);
    const ul = $(`${prefixo}-lista`);
    const vazioEl = $(`${prefixo}-empty`);
    vazioEl.hidden = itens.length > 0;
    ul.hidden = itens.length === 0;
    ul.innerHTML = itens.map((item, i) => {
      const { titulo, sub, chip } = mapear(item);
      return `<li class="row"><span class="ord num">${pad2(i + 1)}</span><div class="who"><b>${esc(titulo)}</b><small>${esc(sub)}</small></div>${chip}</li>`;
    }).join('');
  }

  function atualizarBadges(d) {
    const bopsPend = state.carregado ? BASES_OP.filter(b => !state.bops[b.id]?.marcada).length : 0;
    const valores = { ausencias: d.naoAval.length + d.ausentes.length, pendentes: d.pendentes.length, bops: bopsPend };
    $$('[data-badge]').forEach(el => {
      const n = valores[el.dataset.badge] || 0;
      el.hidden = !n;
      el.textContent = String(n);
    });
  }

  function renderBops() {
    const total = BASES_OP.length;
    const enviadas = BASES_OP.filter(b => state.bops[b.id]?.marcada).length;
    const pendentes = total - enviadas;
    const pct = Math.round((enviadas / total) * 100);
    const status = enviadas === total ? `Todas as ${total} bases enviaram a Ata!` : `${pendentes} base(s) pendente(s) de envio`;

    const valores = { total: String(total), env: String(enviadas), pen: String(pendentes), pct: `${pct}%`, status };
    $$('[data-bop]').forEach(el => {
      const chave = el.dataset.bop;
      if (chave === 'barra') el.style.width = `${pct}%`;
      else el.textContent = valores[chave];
    });

    const lista = BASES_OP.filter(b => {
      const env = Boolean(state.bops[b.id]?.marcada);
      return state.filtroBop === 'ENVIADA' ? env : state.filtroBop === 'PENDENTE' ? !env : true;
    });

    $('bops-grid').innerHTML = lista.length
      ? lista.map(b => {
          const info = state.bops[b.id];
          const env = Boolean(info?.marcada);
          return `
            <article class="bop ${env ? 'enviada' : ''}">
              <div class="bop-top">
                <h3>${esc(b.nome)}</h3>
                <span class="st ${env ? 'ok' : 'no'}">${env ? 'ENVIADA' : 'PENDENTE'}</span>
              </div>
              <div class="bop-meta">${env ? `Recebido em ${esc(info.dataHora || 'data não informada')}` : `Pendente · ${esc(b.regiao)}`}</div>
            </article>`;
        }).join('')
      : '<p class="empty">Nenhuma base neste filtro.</p>';

    atualizarBadges(derivar(state.ataId));
  }

  /* ═════ Navegação por abas ═════ */
  function viewDoHash() {
    const v = window.location.hash.slice(1);
    return VIEWS.includes(v) ? v : 'resumo';
  }

  function aplicarView(view, { rolar = true } = {}) {
    state.view = view;
    document.body.dataset.view = view;
    $$('.view').forEach(el => el.classList.toggle('is-active', el.dataset.view === view));
    $$('[data-tab]').forEach(el => {
      if (el.dataset.tab === view) el.setAttribute('aria-current', 'page');
      else el.removeAttribute('aria-current');
    });
    if (rolar) window.scrollTo(0, 0);
  }

  function irPara(view) {
    if (window.location.hash.slice(1) === view) aplicarView(view);
    else window.location.hash = view;
  }

  /* ═════ Filtros ═════ */
  function sincronizarFiltrosUi() {
    const f = state.filtros;
    $('filtro-busca').value = f.busca;
    $('filtro-sexo').value = f.sexo;
    $('filtro-faixa').value = f.faixa;
    $$('[data-filtro-status]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.filtroStatus === f.status)));
  }

  function limparFiltros() {
    state.filtros = filtrosPadrao();
    sincronizarFiltrosUi();
    renderAvaliados();
  }

  /* ═════ Impressão / PDF ═════ */
  function textoTituloImpressao(modo) {
    const ata = state.atas.find(a => a.id === state.ataId);
    const t = (ata ? rotuloAta(ata).replace('TAF · ', 'TAF ') : 'Ata TAF').toUpperCase();
    if (modo === 'bops') return 'CONSULTA - SITUAÇÃO DE ENVIO DE ATAS (BOPS)';
    if (modo === 'pendentes') return `CONSULTA - EFETIVO PENDENTE · ${t}`;
    if (modo === 'ata') return `CONSULTA - ${t}`;
    return `CONSULTA - ${t} E SITUAÇÃO DAS BOPS`;
  }

  let detalhesAbertos = [];
  let filtrosAntesImpressao = null;

  function prepararImpressao() {
    setText('print-titulo', textoTituloImpressao(document.body.dataset.print || 'completo'));
    setText('print-subtitulo', `Modo somente consulta · Emitido em ${new Date().toLocaleString('pt-BR')}`);
    detalhesAbertos = $$('details').filter(d => !d.open);
    detalhesAbertos.forEach(d => { d.open = true; });

    filtrosAntesImpressao = { ...state.filtros };
    if (filtrosAtivos()) {
      state.filtros = filtrosPadrao();
      renderAvaliados();
    }
  }

  function finalizarImpressao() {
    document.body.dataset.print = 'completo';
    detalhesAbertos.forEach(d => { d.open = false; });
    detalhesAbertos = [];

    if (filtrosAntesImpressao) {
      const tinhaFiltro = filtrosAtivos(filtrosAntesImpressao);
      state.filtros = filtrosAntesImpressao;
      filtrosAntesImpressao = null;
      if (tinhaFiltro) {
        sincronizarFiltrosUi();
        renderAvaliados();
      }
    }
  }

  function imprimir(modo) {
    document.body.dataset.print = modo;
    window.print();
  }

  /* ═════ Menu de exportação ═════ */
  function posicionarMenuPdf() {
    const menu = $('menu-pdf');
    const botao = $('btn-pdf');
    if (!menu || !botao || menu.hidden) return;

    const rect = botao.getBoundingClientRect();
    const margem = 12;
    const larguraDisponivel = Math.max(220, window.innerWidth - margem * 2);
    const largura = Math.min(300, larguraDisponivel);

    menu.style.width = `${largura}px`;
    const left = Math.min(
      Math.max(margem, rect.right - largura),
      window.innerWidth - largura - margem
    );
    menu.style.left = `${Math.round(left)}px`;
    menu.style.right = 'auto';

    const top = Math.max(margem, Math.round(rect.bottom + 8));
    menu.style.top = `${top}px`;
    menu.style.maxHeight = 'none';
    menu.style.overflowY = 'visible';
  }

  function alternarMenu(abrir) {
    const menu = $('menu-pdf');
    const botao = $('btn-pdf');
    const mostrar = typeof abrir === 'boolean' ? abrir : menu.hidden;
    menu.hidden = !mostrar;
    botao.setAttribute('aria-expanded', String(mostrar));
    if (mostrar) {
      posicionarMenuPdf();
      menu.querySelector('button')?.focus();
    }
  }

  /* ═════ Eventos ═════ */
  function configurarEventos() {
    document.addEventListener('click', e => {
      const alvo = e.target;

      if (!alvo.closest('.menu') && !alvo.closest('#menu-pdf')) alternarMenu(false);

      const imp = alvo.closest('[data-imprimir]');
      if (imp) { alternarMenu(false); imprimir(imp.dataset.imprimir); return; }

      if (alvo.closest('#btn-pdf')) { alternarMenu(); return; }
      if (alvo.closest('#btn-atualizar') || alvo.closest('#btn-tentar-novamente')) { carregarDados(); return; }
      if (alvo.closest('#limpar-filtros')) { limparFiltros(); return; }

      const ir = alvo.closest('[data-ir]');
      if (ir) {
        if (ir.dataset.status) {
          state.filtros = { ...filtrosPadrao(), status: ir.dataset.status };
          sincronizarFiltrosUi();
          renderAvaliados();
        }
        irPara(ir.dataset.ir);
        return;
      }

      const fs = alvo.closest('[data-filtro-status]');
      if (fs) {
        state.filtros.status = fs.dataset.filtroStatus;
        sincronizarFiltrosUi();
        renderAvaliados();
        return;
      }

      const fb = alvo.closest('[data-filtro-bop]');
      if (fb) {
        state.filtroBop = fb.dataset.filtroBop;
        $$('[data-filtro-bop]').forEach(b => b.setAttribute('aria-pressed', String(b === fb)));
        renderBops();
      }
    });

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !$('menu-pdf').hidden) { alternarMenu(false); $('btn-pdf').focus(); }
    });

    window.addEventListener('resize', () => {
      if (!$('menu-pdf').hidden) posicionarMenuPdf();
    });

    $('seletor-ata').addEventListener('change', e => {
      state.ataId = e.target.value;
      sincronizarUrl();
      renderAta();
    });

    $('filtro-busca').addEventListener('input', debounce(e => {
      state.filtros.busca = e.target.value;
      renderAvaliados();
    }, 120));
    $('filtro-sexo').addEventListener('change', e => { state.filtros.sexo = e.target.value; renderAvaliados(); });
    $('filtro-faixa').addEventListener('change', e => { state.filtros.faixa = e.target.value; renderAvaliados(); });

    window.addEventListener('hashchange', () => aplicarView(viewDoHash()));
    window.addEventListener('beforeprint', prepararImpressao);
    window.addEventListener('afterprint', finalizarImpressao);

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || !state.carregado) return;
      if (Date.now() - state.ultimaCarga > INTERVALO_REFRESH_MS) carregarDados();
    });
  }

  /* ═════ Inicialização ═════ */
  function iniciar() {
    $('filtro-faixa').insertAdjacentHTML('beforeend', FAIXAS.map(f => `<option>${esc(f)}</option>`).join(''));
    configurarEventos();
    aplicarView(viewDoHash(), { rolar: false });
    carregarDados();
  }

  iniciar();
})();
