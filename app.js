'use strict';

const $ = (seletor, raiz = document) => raiz.querySelector(seletor);
const $$ = (seletor, raiz = document) => [...raiz.querySelectorAll(seletor)];

const TITULOS = {
  entrar: 'Entrar', inicio: 'Oficina', preco: 'Adicionar serviço', orcamento: 'Montar orçamento',
  pronto: 'Orçamento pronto', finalizado: 'Serviço finalizado', consulta: 'Consultar planilha'
};
const SEM_INTERNET = 'Não foi possível adicionar. Você precisa estar conectado à internet.';

let base = { precos: [], orcamentos: [], oficina: {}, linhasComProblema: [] };
let baseCarregada = false;
let telaAtual = '';
let pdfPronto = null;
let versaoNova = false;

/* ---------- Texto, dinheiro e datas ---------- */

function criar(tag, props = {}, ...filhos) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...filhos);
  return el;
}

const reais = (v) => 'R$ ' + v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const somar = (valores) => Math.round(valores.reduce((a, b) => a + b, 0) * 100) / 100;

function lerDinheiro(texto) {
  let t = String(texto).replace(/[R$\s]/g, '');
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  return /^\d+(\.\d+)?$/.test(t) ? Math.round(Number(t) * 100) / 100 : null;
}

const mostrarDinheiro = (v) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function hoje() {
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
}

const dataBrasil = (iso) => iso.split('-').reverse().join('/');

function anoValido(texto) {
  const n = Number(texto);
  return /^\d{4}$/.test(texto) && n >= 1900 && n <= new Date().getFullYear() + 2 ? n : null;
}

function textoAnos(p) {
  if (p.anoDe === null) return 'todos os anos';
  return p.anoDe === p.anoAte ? String(p.anoDe) : `${p.anoDe} a ${p.anoAte}`;
}

function formatarTelefone(texto) {
  const n = texto.replace(/\D/g, '').replace(/^0+/, '').slice(0, 11);
  if (!n) return '';
  if (n.length <= 2) return `(${n}`;
  const corte = n.length === 11 ? 7 : 6;
  return `(${n.slice(0, 2)}) ${n.slice(2, corte)}${n.length > corte ? `-${n.slice(corte)}` : ''}`;
}

// As três funções abaixo seguem as mesmas regras do código da planilha.
const normalizar = (v) => String(v).trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/(\d),(\d)/g, '$1.$2').replace(/[^a-z0-9.]+/g, ' ').trim();
const chaveCarro = (v) => normalizar(v).replace(/ /g, '');
const chaveServico = (v) => normalizar(v).split(' ')
  .filter((p) => !['de', 'da', 'do', 'das', 'dos', 'a', 'o', 'as', 'os'].includes(p))
  .map((p) => (p === 'trocar' ? 'troca' : p)).join('');

function precosDe(carro, ano, servico) {
  return base.precos.filter((p) => chaveCarro(p.carro) === chaveCarro(carro) &&
    (p.anoDe === null || (p.anoDe <= ano && ano <= p.anoAte)) &&
    (servico === undefined || chaveServico(p.servico) === chaveServico(servico)));
}

/* ---------- Conversa com a planilha ---------- */

class Falha extends Error {
  constructor(codigo, mensagem, dados = {}) { super(mensagem); this.codigo = codigo; this.dados = dados; }
}

async function pedir(acao, dados = {}, link = localStorage.getItem('link')) {
  if (!navigator.onLine) throw new Falha('internet', SEM_INTERNET);
  const controle = new AbortController();
  const relogio = setTimeout(() => controle.abort(), 45000);
  let resposta;
  try {
    // Sem cabeçalho próprio: assim o Google aceita o pedido vindo de outro endereço.
    const r = await fetch(link, {
      method: 'POST', signal: controle.signal,
      body: JSON.stringify({ ...dados, acao, acesso: localStorage.getItem('acesso') })
    });
    resposta = await r.json();
  } catch {
    throw new Falha('internet', SEM_INTERNET + ' Se a internet estiver funcionando, espere um minuto e tente de novo.');
  } finally {
    clearTimeout(relogio);
  }
  if (!resposta.ok) {
    if (resposta.erro === 'sessao') {
      localStorage.removeItem('acesso');
      abrir('entrar');
      avisar(resposta.mensagem, true);
    }
    throw new Falha(resposta.erro, resposta.mensagem || '', resposta);
  }
  return resposta;
}

async function atualizarBase() {
  try {
    base = await pedir('dados');
    baseCarregada = true;
    mostrarProblemas();
    if (telaAtual === 'finalizado') listarOrcamentos();
    if (telaAtual === 'orcamento') itens.forEach((i) => i.consultar());
  } catch (e) {
    if (e.codigo === 'internet') {
      avisar(baseCarregada
        ? 'Sem conexão com a planilha. Os preços podem estar desatualizados.'
        : 'Você está sem conexão com a planilha. Conecte à internet para usar os preços e salvar.', true);
    } else if (e.codigo !== 'sessao') avisar(e.message, true);
  }
}

function mostrarProblemas() {
  const linhas = base.linhasComProblema;
  $('#problemas').hidden = !linhas.length;
  $('#problemas').textContent = linhas.length
    ? `Na aba Preços da planilha, falta preencher ou corrigir: linha ${linhas.slice(0, 8).join(', ')}${linhas.length > 8 ? '…' : ''}. Até lá, o app não usa ${linhas.length > 1 ? 'essas linhas' : 'essa linha'}.`
    : '';
}

/* ---------- Telas ---------- */

function avisar(texto, ruim = false) {
  const aviso = $('#aviso');
  aviso.textContent = texto;
  aviso.className = ruim ? 'ruim' : '';
  aviso.hidden = !texto;
}

function abrir(tela) {
  if (tela !== 'entrar' && !localStorage.getItem('acesso')) tela = 'entrar';
  telaAtual = tela;
  $$('main > section').forEach((s) => { s.hidden = s.id !== 'tela-' + tela; });
  $('#titulo').textContent = TITULOS[tela];
  $('#voltar').hidden = tela === 'entrar' || tela === 'inicio';
  avisar('');
  $$('.erro').forEach((e) => { e.textContent = ''; });
  $$('dialog[open]').forEach((d) => d.close());
  window.scrollTo(0, 0);
  if (tela === 'entrar') $('#form-entrar').link.value = localStorage.getItem('link') || '';
  if (tela === 'finalizado') listarOrcamentos();
  if (tela === 'inicio' && versaoNova) location.reload();
}

// O botão Voltar do Android volta para o início em vez de fechar o app.
function ir(tela) {
  if (tela === 'inicio') {
    if (history.state && history.state.tela) history.back();
    else abrir('inicio');
    return;
  }
  if (history.state && history.state.tela) history.replaceState({ tela }, '');
  else history.pushState({ tela }, '');
  abrir(tela);
  if (tela === 'consulta') carregarConsulta();
  else if (tela !== 'pronto') atualizarBase();
}

window.addEventListener('popstate', () => abrir('inicio'));
$('#voltar').addEventListener('click', () => ir('inicio'));
$$('[data-ir]').forEach((b) => b.addEventListener('click', () => ir(b.dataset.ir)));

/* ---------- Rascunhos: o que foi digitado não se perde ---------- */

const rascunhos = {
  ler: (nome) => JSON.parse(localStorage.getItem('rascunho-' + nome) || 'null'),
  gravar: (nome, dados) => localStorage.setItem('rascunho-' + nome, JSON.stringify(dados)),
  apagar: (nome) => localStorage.removeItem('rascunho-' + nome)
};

function lerCampos(form) {
  return Object.fromEntries($$('[name]', form).map((c) => [c.name, c.value]));
}

function preencher(form, dados) {
  Object.entries(dados).forEach(([nome, valor]) => { if (form.elements[nome]) form.elements[nome].value = valor; });
}

// Repetir o mesmo pedido usa o mesmo id, e a planilha não grava duas vezes.
function idDoPedido(nome, conteudo) {
  const texto = JSON.stringify(conteudo);
  const anterior = JSON.parse(localStorage.getItem('pedido-' + nome) || 'null');
  if (anterior && anterior.texto === texto) return anterior.id;
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2);
  localStorage.setItem('pedido-' + nome, JSON.stringify({ texto, id }));
  return id;
}

async function salvar(form, nome, acao, conteudo) {
  const botao = $('.principal', form);
  const rotulo = botao.textContent;
  botao.disabled = true;
  botao.textContent = 'Salvando…';
  try {
    const r = await pedir(acao, { ...conteudo, id: idDoPedido(nome, conteudo) });
    localStorage.removeItem('pedido-' + nome);
    rascunhos.apagar(nome);
    return r;
  } finally {
    botao.disabled = false;
    botao.textContent = rotulo;
  }
}

function mostrarErro(form, mensagem, campo) {
  $('.erro', form).textContent = mensagem;
  if (campo) campo.focus();
}

// Confere os campos obrigatórios e devolve true quando está tudo certo.
function conferir(form, regras) {
  for (const [nome, mensagem, teste] of regras) {
    const campo = form.elements[nome];
    if (!teste(campo.value.trim())) { mostrarErro(form, mensagem, campo); return false; }
  }
  mostrarErro(form, '');
  return true;
}
const preenchido = (v) => v !== '';
const valorPositivo = (v) => lerDinheiro(v) > 0;

// Mensagens antigas somem quando a pessoa volta a mexer no formulário.
$$('main form').forEach((form) => {
  if (!$('.erro', form)) return;
  form.addEventListener('submit', () => avisar(''), true);
  form.addEventListener('input', () => { avisar(''); mostrarErro(form, ''); }, true);
});

/* ---------- Campos: sugestões, dinheiro e telefone ---------- */

function unicos(valores, chave) {
  const vistos = new Map();
  valores.forEach((v) => { if (!vistos.has(chave(v))) vistos.set(chave(v), v); });
  return [...vistos.values()];
}

function ligarSugestoes(campo, opcoes) {
  let lista = null;
  const fechar = () => { if (lista) lista.remove(); lista = null; };
  const mostrar = () => {
    fechar();
    const busca = normalizar(campo.value).split(' ').filter(Boolean);
    if (!busca.length) return;
    const achados = opcoes().filter((o) => busca.every((p) => normalizar(o).includes(p)) && o !== campo.value).slice(0, 5);
    if (!achados.length) return;
    lista = criar('div', { className: 'sugestoes' });
    achados.forEach((o) => {
      const b = criar('button', { type: 'button', textContent: o });
      // Impede que o campo perca o foco antes de a sugestão ser escolhida.
      b.addEventListener('pointerdown', (e) => e.preventDefault());
      b.addEventListener('click', (e) => {
        e.preventDefault();
        campo.value = o;
        fechar();
        campo.dispatchEvent(new Event('input', { bubbles: true }));
        fechar();
        campo.dispatchEvent(new Event('change', { bubbles: true }));
      });
      lista.append(b);
    });
    campo.closest('label').after(lista);
  };
  campo.addEventListener('input', mostrar);
  campo.addEventListener('blur', () => setTimeout(fechar, 150));
}

const sugestoes = {
  carro: () => unicos(base.precos.map((p) => p.carro), chaveCarro),
  servico: () => unicos(base.precos.map((p) => p.servico), chaveServico)
};

function ligarDinheiro(campo) {
  limitar(campo, aceitarDinheiro);
  campo.addEventListener('blur', () => {
    const v = lerDinheiro(campo.value);
    if (v !== null) campo.value = mostrarDinheiro(v);
  });
}

$$('[data-sugere]').forEach((c) => ligarSugestoes(c, sugestoes[c.dataset.sugere]));
$$('[data-dinheiro]').forEach(ligarDinheiro);

// Limita a digitação ao formato do campo. "aceitar" recebe o texto novo e o anterior e devolve o que fica.
function limitar(campo, aceitar) {
  let anterior = campo.value;
  campo.addEventListener('focus', () => { anterior = campo.value; });
  campo.addEventListener('input', () => {
    const digitado = campo.value;
    const final = aceitar(digitado, anterior);
    if (final !== digitado) {
      // Mantém o cursor depois do mesmo número de letras e números.
      const contar = (t) => t.replace(/[^a-z0-9]/gi, '').length;
      const antes = contar(digitado.slice(0, campo.selectionStart));
      campo.value = final;
      let posicao = 0;
      while (posicao < final.length && contar(final.slice(0, posicao)) < antes) posicao++;
      if (final === anterior) posicao = Math.max(0, posicao - Math.max(0, contar(digitado) - contar(final)));
      if (antes === contar(digitado)) posicao = final.length;
      campo.setSelectionRange(posicao, posicao);
    }
    anterior = campo.value;
  }, true);
}

function aceitarTelefone(novo, anterior) {
  let n = novo.replace(/\D/g, '');
  const antes = anterior.replace(/\D/g, '');
  // Número colado com o código do Brasil. Digitando, 55 pode ser o DDD.
  if (n.length > 11 && antes.length < 10 && n.startsWith('55')) n = n.slice(2);
  // Com o telefone completo, um número a mais no meio não empurra os outros.
  if (n.length > 11 && antes.length === 11) return anterior;
  return formatarTelefone(n);
}

const PLACA = [/[A-Z]/, /[A-Z]/, /[A-Z]/, /\d/, /[A-Z0-9]/, /\d/, /\d/];
const comecoDePlaca = (t) => t.length <= 7 && [...t.toUpperCase()].every((letra, i) => PLACA[i].test(letra));

function aceitarPlaca(novo, anterior) {
  const limpo = novo.replace(/[^a-z0-9]/gi, '');
  if (comecoDePlaca(limpo)) return limpo;
  // Ao corrigir uma letra no meio, a placa fica fora do formato por um instante.
  if (limpo.length <= 7 && (limpo.length < anterior.length || !comecoDePlaca(anterior))) return limpo;
  return anterior;
}

const aceitarAno = (novo, anterior) => {
  const n = novo.replace(/\D/g, '');
  return n.length > 4 ? (anterior.length === 4 ? anterior : n.slice(0, 4)) : n;
};

function aceitarDinheiro(novo, anterior) {
  const limpo = novo.replace(/[^\d.,]/g, '');
  const inteiros = limpo.split(',')[0].replace(/\./g, '').length;
  return /^[\d.]*(,\d{0,2})?$/.test(limpo) && inteiros <= 7 ? limpo : anterior;
}

$$('[data-telefone]').forEach((c) => limitar(c, aceitarTelefone));
$$('[data-placa]').forEach((c) => limitar(c, aceitarPlaca));
$$('[data-ano]').forEach((c) => limitar(c, aceitarAno));

/* ---------- Entrar ---------- */

$('#form-entrar').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const link = form.link.value.trim();
  if (!/^https:\/\/script\.google\.com\/(a\/[^/]+\/)?macros\/s\/[\w-]+\/exec$/.test(link)) {
    mostrarErro(form, 'Confira o link. Ele começa com https://script.google.com e termina com /exec.', form.link);
    return;
  }
  if (!form.senha.value) { mostrarErro(form, 'Digite a senha.', form.senha); return; }
  const botao = $('.principal', form);
  botao.disabled = true;
  botao.textContent = 'Entrando…';
  try {
    const r = await pedir('entrar', { senha: form.senha.value }, link);
    localStorage.setItem('link', link);
    localStorage.setItem('acesso', r.acesso);
    form.senha.value = '';
    history.replaceState(null, '');
    abrir('inicio');
    atualizarBase();
  } catch (erro) {
    mostrarErro(form, erro.codigo === 'internet'
      ? 'Não foi possível entrar. Confira a internet e o link da planilha.' : erro.message);
  } finally {
    botao.disabled = false;
    botao.textContent = 'Entrar';
  }
});

/* ---------- Adicionar serviço ---------- */

const formPreco = $('#form-preco');

function limparRepetido() { $('#repetido').hidden = true; $('#repetido').replaceChildren(); }

formPreco.addEventListener('input', () => { limparRepetido(); rascunhos.gravar('preco', lerCampos(formPreco)); });

formPreco.addEventListener('submit', (e) => { e.preventDefault(); salvarPreco('verificar'); });

async function salvarPreco(modo, alvo) {
  const f = formPreco;
  const certo = conferir(f, [
    ['carro', 'Digite o carro com o motor.', preenchido],
    ['anoDe', 'Digite o ano com 4 números.', (v) => anoValido(v) !== null],
    ['anoAte', 'Digite o ano final com 4 números, ou deixe vazio.', (v) => v === '' || anoValido(v) !== null],
    ['anoAte', 'O ano final não pode ser menor que o inicial.', (v) => v === '' || Number(v) >= Number(f.anoDe.value)],
    ['servico', 'Digite o serviço.', preenchido],
    ['valor', 'Digite o valor da mão de obra.', valorPositivo]
  ]);
  if (!certo) return;
  if (modo === 'adicionar' && !f.obs.value.trim()) {
    mostrarErro(f, 'Escreva na observação o que muda neste valor. Depois toque de novo em Adicionar com observação.', f.obs);
    return;
  }
  const conteudo = {
    carro: f.carro.value.trim(), anoDe: Number(f.anoDe.value), anoAte: Number(f.anoAte.value || f.anoDe.value),
    servico: f.servico.value.trim(), valor: lerDinheiro(f.valor.value), obs: f.obs.value.trim(), modo
  };
  if (alvo) conteudo.alvo = alvo;
  $$('#repetido button').forEach((b) => { b.disabled = true; });
  try {
    await salvar(f, 'preco', 'salvarPreco', conteudo);
    f.reset();
    limparRepetido();
    window.scrollTo(0, 0);
    avisar(modo === 'sobrescrever' ? 'Preço atualizado.' : 'Serviço adicionado.');
    base = { ...base, ...(await pedir('dados')) };
    mostrarProblemas();
  } catch (erro) {
    if (erro.codigo === 'repetido') mostrarRepetido(erro.dados.repetidos, conteudo);
    // Depois de salvar, uma falha ao recarregar a lista não é uma falha ao salvar.
    else if (f.carro.value) mostrarErro(f, erro.message);
    $$('#repetido button').forEach((b) => { b.disabled = false; });
  }
}

function mostrarRepetido(repetidos, novo) {
  const quadro = $('#repetido');
  quadro.replaceChildren();
  repetidos.forEach((p) => {
    const sobra = p.anoDe !== null && (p.anoDe < novo.anoDe || p.anoAte > novo.anoAte);
    let efeito = '';
    if (p.anoDe === null) efeito = 'Este preço vale para todos os anos. Se sobrescrever, o novo valor também valerá para todos.';
    else if (sobra) efeito = 'Se sobrescrever, os outros anos continuam com o valor antigo.';
    const botao = criar('button', { type: 'button', className: 'secundario', textContent: `Trocar ${reais(p.valor)} por ${reais(novo.valor)}` });
    botao.addEventListener('click', () => salvarPreco('sobrescrever', p));
    quadro.append(
      criar('p', {}, criar('strong', { textContent: `Serviço já encontrado no valor de ${reais(p.valor)}.` })),
      criar('p', { textContent: `${p.carro}, ${textoAnos(p)}: ${p.servico}${p.obs ? `. Observação: ${p.obs}` : ''}` }));
    if (efeito) quadro.append(criar('p', { textContent: efeito }));
    quadro.append(botao);
  });
  const adicionar = criar('button', { type: 'button', className: 'secundario', textContent: 'Adicionar com observação' });
  adicionar.addEventListener('click', () => salvarPreco('adicionar'));
  quadro.append(criar('p', { textContent: 'Ou mantenha os dois valores. O orçamento vai perguntar qual cobrar.' }), adicionar);
  quadro.hidden = false;
  quadro.scrollIntoView({ block: 'center' });
}

// Escrever a observação não deve fechar o aviso de valor repetido.
formPreco.obs.addEventListener('input', (e) => { e.stopPropagation(); rascunhos.gravar('preco', lerCampos(formPreco)); });

/* ---------- Montar orçamento ---------- */

const formOrc = $('#form-orcamento');
let itens = [];
let pecas = [];

const carroEAno = () => ({ carro: formOrc.carro.value.trim(), ano: anoValido(formOrc.ano.value.trim()) });

function servicosParaOCarro() {
  const { carro, ano } = carroEAno();
  const doCarro = carro && ano ? precosDe(carro, ano).map((p) => p.servico) : [];
  return unicos([...doCarro, ...base.precos.map((p) => p.servico)], chaveServico);
}

function novoItem(inicio = {}) {
  const item = { manual: inicio.manual || false, pendente: false, novo: false };
  const servico = criar('input', { autocomplete: 'off', placeholder: 'Troca da correia dentada', value: inicio.servico || '' });
  const valor = criar('input', { inputMode: 'decimal', autocomplete: 'off', placeholder: '0,00', value: inicio.valor || '' });
  const guardar = criar('input', { type: 'checkbox', checked: inicio.guardar !== false });
  const escolhas = criar('div', { className: 'escolhas' });
  const nota = criar('p', { className: 'nota' });
  const marcar = criar('label', { className: 'marcar', hidden: true }, guardar, 'Guardar este preço na base');
  const remover = criar('button', { type: 'button', className: 'remover', textContent: 'Remover serviço' });
  item.el = criar('div', { className: 'item' }, criar('label', {}, 'Serviço', servico), escolhas, nota,
    criar('label', {}, 'Mão de obra (R$)', valor), marcar, remover);

  item.dados = () => ({ servico: servico.value.trim(), valor: lerDinheiro(valor.value), guardar: item.novo && guardar.checked });
  item.rascunho = () => ({ servico: servico.value, valor: valor.value, manual: item.manual, guardar: guardar.checked });
  item.campos = { servico, valor };

  item.consultar = () => {
    const { carro, ano } = carroEAno();
    item.consultado = servico.value.trim();
    escolhas.replaceChildren();
    nota.textContent = '';
    item.pendente = false;
    item.novo = false;
    marcar.hidden = true;
    if (!carro || !ano || !servico.value.trim() || !baseCarregada) return;
    const achados = precosDe(carro, ano, servico.value);
    const valores = [...new Set(achados.map((p) => p.valor))];

    if (!achados.length) {
      item.novo = true;
      marcar.hidden = false;
      nota.textContent = 'Este serviço ainda não está na base para este carro e ano. Digite o valor.';
      if (!item.manual) valor.value = '';
    } else if (valores.length === 1) {
      if (!item.manual) valor.value = mostrarDinheiro(valores[0]);
      const obs = achados.map((p) => p.obs).filter(Boolean).join('; ');
      nota.textContent = `Na base: ${reais(valores[0])}${obs ? `. ${obs}` : ''}`;
    } else {
      item.pendente = !item.manual;
      if (!item.manual) valor.value = '';
      nota.textContent = 'Há mais de um valor na base. Qual cobrar?';
      achados.forEach((p) => {
        const b = criar('button', { type: 'button', className: 'escolha', textContent: reais(p.valor) + (p.obs ? ` – ${p.obs}` : ' – sem observação') });
        b.setAttribute('aria-pressed', String(item.manual && lerDinheiro(valor.value) === p.valor));
        b.addEventListener('click', () => {
          $$('.escolha', escolhas).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
          valor.value = mostrarDinheiro(p.valor);
          item.manual = true;
          item.pendente = false;
          mudouOrcamento();
        });
        escolhas.append(b);
      });
      escolhas.before(nota);
    }
    somarOrcamento();
  };

  ligarSugestoes(servico, servicosParaOCarro);
  ligarDinheiro(valor);
  servico.addEventListener('change', () => {
    // O navegador pode repetir o aviso de mudança; só um serviço diferente zera o valor.
    if (servico.value.trim() === item.consultado) return;
    item.manual = false;
    item.consultar();
    mudouOrcamento();
  });
  valor.addEventListener('input', () => { item.manual = valor.value !== ''; item.pendente = false; mudouOrcamento(); });
  remover.addEventListener('click', () => {
    itens = itens.filter((i) => i !== item);
    item.el.remove();
    if (!itens.length) novoItem();
    mostrarRemover();
    mudouOrcamento();
  });

  itens.push(item);
  $('#itens').append(item.el);
  mostrarRemover();
  item.consultar();
  return item;
}

function mostrarRemover() {
  [itens, pecas].forEach((lista) => lista.forEach((i) => { $('.remover', i.el).hidden = lista.length === 1; }));
}

function novaPeca(inicio = {}) {
  const nome = criar('input', { autocomplete: 'off', placeholder: 'Correia dentada', value: inicio.nome || '' });
  const valor = criar('input', { inputMode: 'decimal', autocomplete: 'off', placeholder: '0,00', value: inicio.valor || '' });
  const remover = criar('button', { type: 'button', className: 'remover', textContent: 'Remover peça' });
  const peca = {
    campos: { nome, valor },
    el: criar('div', { className: 'item' }, criar('label', {}, 'Peça', nome), criar('label', {}, 'Valor da peça (R$)', valor), remover),
    vazia: () => !nome.value.trim() && !valor.value.trim(),
    dados: () => ({ nome: nome.value.trim(), valor: lerDinheiro(valor.value) }),
    rascunho: () => ({ nome: nome.value, valor: valor.value })
  };
  ligarDinheiro(valor);
  remover.addEventListener('click', () => {
    pecas = pecas.filter((p) => p !== peca);
    peca.el.remove();
    if (!pecas.length) novaPeca();
    mostrarRemover();
    mudouOrcamento();
  });
  pecas.push(peca);
  $('#pecas').append(peca.el);
  mostrarRemover();
  return peca;
}

function somarOrcamento() {
  $('#total-orcamento').textContent = reais(somar([...itens, ...pecas].map((i) => i.dados().valor || 0)));
}

function mudouOrcamento() {
  somarOrcamento();
  rascunhos.gravar('orcamento', { campos: lerCampos(formOrc), itens: itens.map((i) => i.rascunho()), pecas: pecas.map((p) => p.rascunho()) });
}

function iniciarOrcamento(rascunho) {
  formOrc.reset();
  itens = [];
  pecas = [];
  $('#itens').replaceChildren();
  $('#pecas').replaceChildren();
  if (rascunho) preencher(formOrc, rascunho.campos);
  (rascunho && rascunho.itens.length ? rascunho.itens : [{}]).forEach((i) => novoItem(i));
  (rascunho && rascunho.pecas && rascunho.pecas.length ? rascunho.pecas : [{}]).forEach((p) => novaPeca(p));
  somarOrcamento();
}

formOrc.addEventListener('input', mudouOrcamento);
let carroConsultado = '';
['carro', 'ano'].forEach((nome) => formOrc[nome].addEventListener('change', () => {
  const agora = JSON.stringify(carroEAno());
  if (agora === carroConsultado) return;
  carroConsultado = agora;
  // Outro carro pode ter outro preço, então os valores são procurados de novo.
  itens.forEach((i) => { i.manual = i.manual && i.novo; i.consultar(); });
  mudouOrcamento();
}));
$('#mais-item').addEventListener('click', () => novoItem().campos.servico.focus());
$('#mais-peca').addEventListener('click', () => novaPeca().campos.nome.focus());

formOrc.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = formOrc;
  // Serviços e peças em branco ficam de fora.
  const servicosUsados = itens.filter((i) => i.campos.servico.value.trim() || i.campos.valor.value.trim());
  const pecasUsadas = pecas.filter((p) => !p.vazia());
  const certo = conferir(f, [
    ['cliente', 'Digite o nome do cliente.', preenchido],
    ['carro', 'Digite o carro com o motor.', preenchido],
    ['ano', 'Digite o ano com 4 números.', (v) => anoValido(v) !== null]
  ]);
  if (!certo) return;
  if (!servicosUsados.length && !pecasUsadas.length) {
    mostrarErro(f, 'Digite pelo menos um serviço ou uma peça.', itens[0].campos.servico);
    return;
  }
  for (const i of servicosUsados) {
    if (!i.dados().servico) { mostrarErro(f, 'Digite o serviço.', i.campos.servico); return; }
    if (i.pendente) { mostrarErro(f, `Escolha qual valor cobrar em "${i.dados().servico}".`); i.el.scrollIntoView({ block: 'center' }); return; }
    if (!(i.dados().valor > 0)) { mostrarErro(f, 'Digite o valor da mão de obra.', i.campos.valor); return; }
  }
  for (const p of pecasUsadas) {
    if (!p.dados().nome) { mostrarErro(f, 'Digite o nome da peça.', p.campos.nome); return; }
    if (!(p.dados().valor > 0)) { mostrarErro(f, 'Digite o valor da peça.', p.campos.valor); return; }
  }
  if (pecasUsadas.length) {
    // Um código antigo na planilha salvaria o orçamento sem as peças.
    if (!base.versao) await atualizarBase();
    if (baseCarregada && !(base.versao >= 3)) {
      mostrarErro(f, 'Falta atualizar o código na Planilha Google para usar as peças.');
      return;
    }
  }
  const conteudo = {
    data: hoje(), cliente: f.cliente.value.trim(), telefone: f.telefone.value.trim(),
    placa: f.placa.value.trim().toUpperCase(), ...carroEAno(), itens: servicosUsados.map((i) => i.dados()),
    pecas: pecasUsadas.map((p) => p.dados())
  };
  let r;
  try {
    r = await salvar(f, 'orcamento', 'salvarOrcamento', conteudo);
  } catch (erro) {
    mostrarErro(f, erro.message);
    return;
  }
  iniciarOrcamento();
  mostrarPronto({ ...conteudo, numero: r.numero });
});

/* ---------- PDF ---------- */

function mostrarPronto(o) {
  const total = somar([...o.itens, ...o.pecas].map((i) => i.valor));
  const linha = (nome, valor, tag = 'span') => criar('li', {}, criar(tag, { textContent: nome }), criar(tag, { textContent: reais(valor) }));
  const lista = (titulo, linhas) => (linhas.length ? [criar('h3', { textContent: titulo }), criar('ul', {}, ...linhas)] : []);
  pdfPronto = new File([gerarPdf(o, base.oficina).output('blob')],
    `Orcamento-${o.numero}.pdf`, { type: 'application/pdf' });
  $('#resumo').replaceChildren(
    criar('p', {}, criar('strong', { textContent: `Orçamento nº ${o.numero}` })),
    criar('p', { textContent: o.cliente }),
    criar('p', { textContent: [o.carro, o.ano, o.placa].filter(Boolean).join(', ') }),
    ...lista('Serviços', o.itens.map((i) => linha(i.servico, i.valor))),
    ...lista('Peças', o.pecas.map((p) => linha(p.nome, p.valor))),
    criar('ul', {}, linha('Total', total, 'strong')));
  $('#enviar-pdf').hidden = !(navigator.canShare && navigator.canShare({ files: [pdfPronto] }));
  ir('pronto');
}

// Segue o modelo do Guilherme. As medidas são em pontos, em uma folha A4 (595 x 842).
function gerarPdf(o, oficina) {
  const doc = new window.jspdf.jsPDF({ unit: 'pt', format: 'a4' });
  const [LARGURA, FIM] = [doc.internal.pageSize.getWidth(), 806];
  const [TEXTO, PRECO] = [33.9, 558.9];
  const [FAIXA, LINHA, ENTRELINHA, TOTAL] = [29.7, 33.5, 16, 50];
  const escrever = (texto, x, y, tamanho, estilo = 'normal', opcoes) =>
    doc.setFont('times', estilo).setFontSize(tamanho).text(texto, x, y, opcoes);
  const quebrar = (texto, tamanho, largura) =>
    doc.setFont('times', 'normal').setFontSize(tamanho).splitTextToSize(texto, largura);

  // Cabeçalho, só na primeira página.
  doc.setFillColor(0, 32, 96).rect(0, 0, LARGURA, 70.8, 'F');
  doc.setTextColor(255).setFillColor(255);
  const nome = oficina.nome || 'Oficina do Magrão';
  if (normalizar(nome) === 'oficina do magrao') desenharTitulo(doc, (LARGURA - 606.1) / 2);
  else escrever(quebrar(nome.toUpperCase(), 24, 540)[0], LARGURA / 2, 33, 24, 'normal', { align: 'center' });
  escrever('Orçamento', LARGURA / 2, 60.7, 20, 'normal', { align: 'center' });
  escrever(dataBrasil(o.data), 578.8, 61.2, 16, 'normal', { align: 'right' });

  doc.setTextColor(0);
  let y = 95.1;
  [['Cliente:', o.cliente], ['Telefone:', o.telefone], ['Veículo:', `${o.carro}, ${o.ano}`], ['Placa:', o.placa]]
    .filter(([, valor]) => valor).forEach(([rotulo, valor]) => {
      escrever(rotulo, TEXTO, y, 16);
      const x = TEXTO + doc.getTextWidth(rotulo) + 6;
      quebrar(valor, 16, PRECO - x).forEach((parte, i) => escrever(parte, x, y + i * 18, 16));
      y += 29.1 + (quebrar(valor, 16, PRECO - x).length - 1) * 18;
    });
  y -= 13.9;

  // Serviços, peças e total vêm um logo abaixo do outro. O que não cabe passa para a página seguinte.
  const secoes = [
    ['Serviços', o.itens.map((i) => [i.servico, i.valor])],
    ['Peças', o.pecas.map((p) => [p.nome, p.valor])]
  ].filter(([, linhas]) => linhas.length);

  const garantir = (altura) => { if (y + altura > FIM) { doc.addPage(); y = 36; } };
  secoes.forEach(([titulo, linhas], s) => {
    linhas.forEach(([descricao, valor], i) => {
      const preco = reais(valor);
      doc.setFont('times', 'normal').setFontSize(14);
      const partes = quebrar(descricao, 14, PRECO - TEXTO - doc.getTextWidth(preco) - 24);
      const altura = LINHA + (partes.length - 1) * ENTRELINHA;
      const ultima = s === secoes.length - 1 && i === linhas.length - 1;
      // O título fica junto da primeira linha, e o total fica junto da última.
      garantir((i === 0 ? FAIXA : 0) + altura + (ultima ? TOTAL : 0));
      if (i === 0) {
        doc.setFillColor(191).rect(0, y, LARGURA, FAIXA, 'F');
        escrever(titulo, TEXTO, y + 20.2, 16, 'bold');
        y += FAIXA;
      }
      escrever(preco, PRECO, y + 20, 14, 'normal', { align: 'right' });
      partes.forEach((parte, n) => escrever(parte, TEXTO, y + 20 + n * ENTRELINHA, 14));
      y += altura;
      doc.setDrawColor(127).setLineWidth(0.5).line(26.7, y - 2, 566.8, y - 2);
    });
    y += 18;
  });

  y += 24;
  const total = reais(somar([...o.itens, ...o.pecas].map((i) => i.valor)));
  escrever('Total', TEXTO, y, 24, 'bold');
  const inicio = TEXTO + doc.getTextWidth('Total') + 10;
  const fim = PRECO - doc.getTextWidth(total) - 12;
  escrever(total, PRECO, y, 24, 'bold', { align: 'right' });
  doc.setDrawColor(0).setLineWidth(0.75).setLineDashPattern([3, 2.25], 0).line(inicio, y + 1, fim, y + 1);
  return doc;
}

// O nome vem desenhado, porque a fonte do modelo (Agency FB) não existe nos celulares.
function desenharTitulo(doc, deslocamento) {
  const passos = [...TITULO_DESENHADO.matchAll(/([MLCZ])([^MLCZ]*)/g)].map(([, tipo, numeros]) => ({
    op: { M: 'm', L: 'l', C: 'c', Z: 'h' }[tipo],
    c: numeros ? numeros.split(',').map((n, i) => Number(n) + (i % 2 ? 0 : deslocamento)) : []
  }));
  doc.path(passos);
  doc.fill();
}

$('#enviar-pdf').addEventListener('click', async () => {
  try {
    await navigator.share({ files: [pdfPronto] });
  } catch (e) {
    if (e.name !== 'AbortError') avisar('Não foi possível abrir o envio. Toque em Baixar PDF e anexe no WhatsApp.', true);
  }
});

$('#baixar-pdf').addEventListener('click', () => {
  const url = URL.createObjectURL(pdfPronto);
  const a = criar('a', { href: url, download: pdfPronto.name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
});

/* ---------- Serviço finalizado ---------- */

const formFim = $('#form-finalizado');

function mostrarOrcamentoUsado() {
  const numero = formFim.orcamento.value;
  $('#orcamento-usado').textContent = numero ? `Dados do orçamento ${numero}. Você pode mudar qualquer campo.` : '';
}

function abrirListaOrcamentos(aberta) {
  $('#lista-orcamentos').hidden = !aberta;
  $('#puxar-orcamento').setAttribute('aria-expanded', String(aberta));
}

function listarOrcamentos() {
  const opcoes = base.orcamentos.map((o) => {
    const b = criar('button', { type: 'button', className: 'escolha', textContent: `${o.numero} – ${o.cliente}, ${o.carro}` });
    b.addEventListener('click', () => usarOrcamento(o));
    return b;
  });
  if (formFim.orcamento.value) {
    const limpar = criar('button', { type: 'button', className: 'escolha', textContent: 'Não usar orçamento e limpar os campos' });
    limpar.addEventListener('click', () => { iniciarFinalizado(); mudouFinalizado(); listarOrcamentos(); });
    opcoes.unshift(limpar);
  }
  $('#lista-orcamentos').replaceChildren(...opcoes);
  $('#puxar-orcamento').hidden = !opcoes.length;
  if (!opcoes.length) abrirListaOrcamentos(false);
}

function usarOrcamento(o) {
  preencher(formFim, { orcamento: o.numero, cliente: o.cliente, telefone: o.telefone, placa: o.placa, carro: o.carro,
    ano: o.ano, servico: o.servicos, maoDeObra: o.maoDeObra ? mostrarDinheiro(o.maoDeObra) : '',
    pecas: o.pecas ? mostrarDinheiro(o.pecas) : '' });
  abrirListaOrcamentos(false);
  mostrarOrcamentoUsado();
  mudouFinalizado();
  listarOrcamentos();
}

$('#puxar-orcamento').addEventListener('click', () => abrirListaOrcamentos($('#lista-orcamentos').hidden));

function somarFinalizado() {
  $('#total-finalizado').textContent = reais(somar([lerDinheiro(formFim.maoDeObra.value) || 0, lerDinheiro(formFim.pecas.value) || 0]));
}

function mudouFinalizado() {
  somarFinalizado();
  rascunhos.gravar('finalizado', lerCampos(formFim));
}

function iniciarFinalizado(rascunho) {
  formFim.reset();
  formFim.data.value = hoje();
  // Limpar o formulário não limpa um campo escondido.
  formFim.orcamento.value = '';
  if (rascunho) preencher(formFim, rascunho);
  abrirListaOrcamentos(false);
  mostrarOrcamentoUsado();
  somarFinalizado();
}

formFim.addEventListener('input', mudouFinalizado);
formFim.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = formFim;
  const certo = conferir(f, [
    ['data', 'Escolha a data de finalização.', preenchido],
    ['cliente', 'Digite o nome do cliente.', preenchido],
    ['carro', 'Digite o carro com o motor.', preenchido],
    ['ano', 'Digite o ano com 4 números, ou deixe vazio.', (v) => v === '' || anoValido(v) !== null],
    ['servico', 'Digite o serviço feito.', preenchido],
    ['maoDeObra', 'Digite o valor da mão de obra.', (v) => valorPositivo(v) || (!lerDinheiro(v) && valorPositivo(f.pecas.value))],
    ['pecas', 'Confira o valor das peças, ou deixe vazio.', (v) => v === '' || lerDinheiro(v) !== null]
  ]);
  if (!certo) return;
  try {
    await salvar(f, 'finalizado', 'finalizar', {
      data: f.data.value, cliente: f.cliente.value.trim(), telefone: f.telefone.value.trim(),
      placa: f.placa.value.trim().toUpperCase(), carro: f.carro.value.trim(), ano: anoValido(f.ano.value.trim()),
      servico: f.servico.value.trim(), maoDeObra: lerDinheiro(f.maoDeObra.value) || 0, pecas: lerDinheiro(f.pecas.value),
      orcamento: f.orcamento.value || null
    });
  } catch (erro) {
    mostrarErro(f, erro.message);
    return;
  }
  iniciarFinalizado();
  window.scrollTo(0, 0);
  avisar('Serviço salvo no histórico.');
  atualizarBase();
});

/* ---------- Consultar planilha ---------- */

const LINHAS_POR_VEZ = 100;
let consulta = [];
let abaAberta = '';
let linhasVisiveis = LINHAS_POR_VEZ;

// "numero" é a linha na planilha. Sem ele, o código da planilha é antigo e não aceita edição.
function prepararLinha(celulas, numero, calculadas) {
  return { celulas, numero, calculadas: calculadas || [], texto: normalizar(celulas.join(' ')), junto: celulas.map(chaveCarro).join(' ') };
}

async function carregarConsulta() {
  if (!consulta.length) $('#consulta-nota').textContent = 'Carregando a planilha…';
  try {
    const { abas } = await pedir('consultar');
    consulta = abas.map((a) => ({
      nome: a.nome,
      colunas: a.colunas,
      tipos: a.tipos || [],
      podeApagar: a.podeApagar && Boolean(a.numeros),
      // No histórico e nos orçamentos, o mais recente vem primeiro.
      linhas: (['historico', 'orcamentos'].includes(normalizar(a.nome)) ? (l) => l.reverse() : (l) => l)(
        a.linhas.map((celulas, i) => prepararLinha(celulas, a.numeros && a.numeros[i], a.calculadas && a.calculadas[i])))
    }));
    if (!consulta.some((a) => a.nome === abaAberta)) abaAberta = consulta.length ? consulta[0].nome : '';
    mostrarConsulta();
    if (abas.some((a) => !a.numeros)) avisar('Falta atualizar o código na Planilha Google para editar e deletar por aqui.', true);
  } catch (e) {
    if (e.codigo === 'sessao') return;
    if (!consulta.length) $('#consulta-nota').textContent = '';
    if (e.codigo === 'internet') {
      avisar(consulta.length
        ? 'Sem conexão com a planilha. Os dados abaixo podem estar desatualizados.'
        : 'Não foi possível abrir a planilha. Você precisa estar conectado à internet.', true);
    } else if (e.codigo === 'pedido') {
      avisar('Falta atualizar o código na Planilha Google para usar a consulta.', true);
    } else avisar(e.message, true);
  }
}

function mostrarConsulta() {
  const palavras = normalizar($('#form-busca').busca.value).split(' ').filter(Boolean);
  const achar = (a) => a.linhas.filter((l) => palavras.every((p) => l.texto.includes(p) || l.junto.includes(p)));
  const abas = consulta.map((a) => ({ ...a, achados: achar(a) }));

  $('#abas').replaceChildren(...abas.map((a) => {
    const b = criar('button', { type: 'button', textContent: `${a.nome} (${a.achados.length})` });
    b.setAttribute('aria-pressed', String(a.nome === abaAberta));
    b.addEventListener('click', () => {
      abaAberta = a.nome;
      linhasVisiveis = LINHAS_POR_VEZ;
      mostrarConsulta();
      $('#tabela').scrollTo(0, 0);
      $('#abas [aria-pressed=true]').scrollIntoView({ block: 'nearest', inline: 'center' });
    });
    return b;
  }));

  const aba = abas.find((a) => a.nome === abaAberta);
  const total = aba ? aba.achados.length : 0;
  const outras = abas.filter((a) => a !== aba && a.achados.length).map((a) => a.nome);
  let nota = '';
  if (aba && !total) {
    if (!palavras.length) nota = 'Esta aba ainda está vazia.';
    else if (outras.length) nota = `Nada encontrado nesta aba. Há resultados em: ${outras.join(', ')}.`;
    else nota = 'Nada encontrado na planilha.';
  }
  $('#consulta-nota').textContent = nota;
  $('#consulta-nota').hidden = !nota;
  $('#tabela').hidden = !total;
  $('#mostrar-mais').hidden = total <= linhasVisiveis;
  if (!total) { $('#tabela').replaceChildren(); return; }

  const numero = (v) => /^(R\$\s?)?[\d.]+(,\d+)?$/.test(v);
  const linhas = aba.achados.slice(0, linhasVisiveis);
  const colunaNumerica = aba.colunas.map((_, i) => linhas.some((l) => l.celulas[i]) &&
    linhas.every((l) => !l.celulas[i] || numero(l.celulas[i])));
  const celula = (tag, texto, i) => criar(tag, {
    textContent: texto,
    className: [colunaNumerica[i] && i > 0 ? 'numero' : '', texto.length <= 16 ? 'curto' : ''].join(' ').trim()
  });
  const celulaEditavel = (l, texto, i) => {
    const td = celula('td', texto, i);
    if (!l.numero) return td;
    const botao = criar('button', { type: 'button', className: 'celula', textContent: texto });
    botao.setAttribute('aria-label', `${aba.colunas[i]}: ${texto || 'vazio'}. Editar`);
    botao.addEventListener('click', () => abrirEdicao(aba, l, i));
    td.replaceChildren(botao);
    return td;
  };
  const celulaApagar = (l) => {
    const botao = criar('button', { type: 'button' });
    botao.setAttribute('aria-label', `Deletar a linha ${l.celulas.filter(Boolean).slice(0, 3).join(', ')}`);
    botao.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/></svg>';
    botao.addEventListener('click', () => abrirExclusao(aba, l));
    return criar('td', { className: 'apagar' }, botao);
  };
  const tabela = $('#tabela');
  const posicao = [tabela.scrollLeft, tabela.scrollTop];
  tabela.replaceChildren(criar('table', {},
    criar('thead', {}, criar('tr', {}, ...aba.colunas.map((c, i) => celula('th', c, i)),
      ...(aba.podeApagar ? [criar('th', { className: 'apagar', ariaLabel: 'Deletar' })] : []))),
    criar('tbody', {}, ...linhas.map((l) => criar('tr', {}, ...l.celulas.map((c, i) => celulaEditavel(l, c, i)),
      ...(aba.podeApagar ? [celulaApagar(l)] : []))))));
  tabela.scrollTo(...posicao);
}

/* ---------- Editar e deletar pela consulta ---------- */

let emEdicao = null;

// A planilha confere o conteúdo da linha antes de mexer, para nunca alterar a linha errada.
const identificar = ({ aba, linha }) => ({ aba: aba.nome, colunas: aba.colunas, numero: linha.numero, antes: linha.celulas });

function abrirJanela(janela) {
  // Cada janela aberta é um pedido novo. Tentar de novo na mesma janela repete o mesmo pedido.
  localStorage.removeItem('pedido-consulta');
  $('.erro', janela).textContent = '';
  janela.showModal();
}

function campoDeEdicao(tipo, texto) {
  if (tipo === 'situacao') {
    const lista = criar('select', {}, ...['Aberto', 'Finalizado'].map((v) => criar('option', { value: v, textContent: v })));
    lista.value = texto || 'Aberto';
    return lista;
  }
  if (tipo === 'data') return criar('input', { type: 'date', value: /^\d{2}\/\d{2}\/\d{4}$/.test(texto) ? texto.split('/').reverse().join('-') : '' });
  if (tipo === 'texto') return criar('textarea', { rows: 3, value: texto });
  const campo = criar('input', { autocomplete: 'off', value: texto });
  if (tipo === 'dinheiro') {
    const valor = lerDinheiro(texto);
    Object.assign(campo, { inputMode: 'decimal', placeholder: '0,00', value: valor === null ? '' : mostrarDinheiro(valor) });
    ligarDinheiro(campo);
  } else if (tipo === 'ano') {
    Object.assign(campo, { inputMode: 'numeric', placeholder: '2008' });
    limitar(campo, aceitarAno);
  } else if (tipo === 'telefone') {
    Object.assign(campo, { type: 'tel', placeholder: '(11) 98765-4321' });
    limitar(campo, aceitarTelefone);
  } else if (tipo === 'placa') {
    Object.assign(campo, { autocapitalize: 'characters', spellcheck: false, placeholder: 'ABC1D23', className: 'maiuscula' });
    limitar(campo, aceitarPlaca);
  }
  return campo;
}

function abrirEdicao(aba, linha, coluna) {
  const tipo = aba.tipos[coluna];
  if (linha.calculadas.includes(coluna)) { avisar(`${aba.colunas[coluna]} é calculado sozinho. Mude os outros valores da linha.`); return; }
  if (tipo === 'travada') { avisar(`${aba.colunas[coluna]} não pode ser mudado.`); return; }
  avisar('');
  const campo = campoDeEdicao(tipo, linha.celulas[coluna]);
  campo.setAttribute('aria-labelledby', 'editar-titulo');
  emEdicao = { aba, linha, coluna, campo, inicial: campo.value };
  $('#editar-titulo').textContent = aba.colunas[coluna];
  $('#editar-linha').textContent = linha.celulas.filter((c, i) => c && i !== coluna).slice(0, 4).join(', ');
  $('#editar-campo').replaceChildren(campo);
  abrirJanela($('#janela-editar'));
  campo.focus();
}

function abrirExclusao(aba, linha) {
  avisar('');
  emEdicao = { aba, linha };
  $('#apagar-linha').replaceChildren(...linha.celulas.flatMap((c, i) => (c
    ? [criar('dt', { textContent: aba.colunas[i] }), criar('dd', { textContent: c })] : [])));
  abrirJanela($('#janela-apagar'));
}

async function enviarMudanca(form, acao, conteudo) {
  const janela = form.closest('dialog');
  try {
    const r = await salvar(form, 'consulta', acao, conteudo);
    janela.close();
    return r;
  } catch (erro) {
    if (erro.codigo === 'sessao') return null;
    if (erro.codigo === 'mudou') {
      janela.close();
      await carregarConsulta();
      avisar('Esta linha tinha mudado na planilha, então nada foi alterado. A lista já está atualizada. Confira e tente de novo.', true);
    } else {
      mostrarErro(form, erro.codigo === 'internet'
        ? 'Não foi possível salvar. Você precisa estar conectado à internet.' : erro.message);
    }
    return null;
  }
}

$('#form-editar').addEventListener('submit', async (e) => {
  e.preventDefault();
  const { aba, linha, coluna, campo, inicial } = emEdicao;
  if (campo.value === inicial) { $('#janela-editar').close(); return; }
  const r = await enviarMudanca(e.target, 'editarCelula', { ...identificar(emEdicao), coluna, valor: campo.value.trim() });
  if (!r) return;
  Object.assign(linha, prepararLinha(r.celulas, r.numero, r.calculadas));
  mostrarConsulta();
  avisar(`${aba.colunas[coluna]} atualizado.`);
  carregarConsulta();
});

$('#form-apagar').addEventListener('submit', async (e) => {
  e.preventDefault();
  const { aba, linha } = emEdicao;
  const r = await enviarMudanca(e.target, 'apagarLinha', identificar(emEdicao));
  if (!r) return;
  const original = consulta.find((a) => a.nome === aba.nome);
  original.linhas = original.linhas.filter((l) => l !== linha);
  mostrarConsulta();
  avisar('Linha deletada.');
  carregarConsulta();
});

$$('[data-fechar]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
$$('dialog').forEach((d) => d.addEventListener('cancel', (e) => {
  // Enquanto salva, a janela fica aberta para mostrar o resultado.
  if ($('.principal', d).disabled) e.preventDefault();
}));

$('#form-busca').addEventListener('input', () => {
  linhasVisiveis = LINHAS_POR_VEZ;
  if (consulta.length) mostrarConsulta();
  $('#tabela').scrollTo(0, 0);
});
$('#form-busca').addEventListener('submit', (e) => { e.preventDefault(); e.target.busca.blur(); });
$('#mostrar-mais').addEventListener('click', () => { linhasVisiveis += LINHAS_POR_VEZ; mostrarConsulta(); });

/* ---------- Início ---------- */

preencher(formPreco, rascunhos.ler('preco') || {});
iniciarOrcamento(rascunhos.ler('orcamento'));
iniciarFinalizado(rascunhos.ler('finalizado'));
history.replaceState(null, '');
abrir('inicio');
if (localStorage.getItem('acesso')) atualizarBase();

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if ('serviceWorker' in navigator) navigator.serviceWorker.getRegistration().then((r) => r && r.update()).catch(() => {});
  if (!localStorage.getItem('acesso')) return;
  if (telaAtual === 'consulta') carregarConsulta();
  else atualizarBase();
});
window.addEventListener('online', () => {
  if (localStorage.getItem('acesso')) { avisar(''); atualizarBase(); }
});

if ('serviceWorker' in navigator) {
  // Quando chega uma versão nova, o app recarrega sozinho, mas só na tela inicial.
  const jaInstalado = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!jaInstalado) return;
    versaoNova = true;
    if (telaAtual === 'inicio') location.reload();
  });
  navigator.serviceWorker.register('sw.js');
}
