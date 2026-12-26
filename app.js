'use strict';

const $ = (seletor, raiz = document) => raiz.querySelector(seletor);
const $$ = (seletor, raiz = document) => [...raiz.querySelectorAll(seletor)];

const TITULOS = {
  entrar: 'Entrar', inicio: 'Oficina', preco: 'Adicionar serviço', orcamento: 'Montar orçamento',
  pronto: 'Orçamento pronto', finalizado: 'Serviço finalizado'
};
const SEM_INTERNET = 'Não foi possível adicionar. Você precisa estar conectado à internet.';

let base = { precos: [], orcamentos: [], oficina: {}, linhasComProblema: [] };
let baseCarregada = false;
let telaAtual = '';
let pdfPronto = null;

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
  let n = texto.replace(/\D/g, '');
  if (n.length > 11 && n.startsWith('55')) n = n.slice(2);
  if (n.length === 11) return `(${n.slice(0, 2)}) ${n.slice(2, 7)}-${n.slice(7)}`;
  if (n.length === 10) return `(${n.slice(0, 2)}) ${n.slice(2, 6)}-${n.slice(6)}`;
  return texto.trim();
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
  window.scrollTo(0, 0);
  if (tela === 'entrar') $('#form-entrar').link.value = localStorage.getItem('link') || '';
  if (tela === 'finalizado') listarOrcamentos();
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
  if (tela !== 'pronto') atualizarBase();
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
  campo.addEventListener('blur', () => {
    const v = lerDinheiro(campo.value);
    if (v !== null) campo.value = mostrarDinheiro(v);
  });
}

$$('[data-sugere]').forEach((c) => ligarSugestoes(c, sugestoes[c.dataset.sugere]));
$$('[data-dinheiro]').forEach(ligarDinheiro);
$$('[data-telefone]').forEach((c) => c.addEventListener('blur', () => { c.value = formatarTelefone(c.value); }));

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
  itens.forEach((i) => { $('.remover', i.el).hidden = itens.length === 1; });
}

function somarOrcamento() {
  $('#total-orcamento').textContent = reais(somar(itens.map((i) => i.dados().valor || 0)));
}

function mudouOrcamento() {
  somarOrcamento();
  rascunhos.gravar('orcamento', { campos: lerCampos(formOrc), itens: itens.map((i) => i.rascunho()) });
}

function iniciarOrcamento(rascunho) {
  formOrc.reset();
  itens = [];
  $('#itens').replaceChildren();
  if (rascunho) preencher(formOrc, rascunho.campos);
  (rascunho && rascunho.itens.length ? rascunho.itens : [{}]).forEach(novoItem);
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

formOrc.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = formOrc;
  // Um serviço vazio no fim da lista é ignorado.
  itens.filter((i) => !i.campos.servico.value.trim() && !i.campos.valor.value.trim()).forEach((i) => {
    if (itens.length > 1) $('.remover', i.el).click();
  });
  const certo = conferir(f, [
    ['cliente', 'Digite o nome do cliente.', preenchido],
    ['carro', 'Digite o carro com o motor.', preenchido],
    ['ano', 'Digite o ano com 4 números.', (v) => anoValido(v) !== null]
  ]);
  if (!certo) return;
  for (const i of itens) {
    if (!i.dados().servico) { mostrarErro(f, 'Digite o serviço.', i.campos.servico); return; }
    if (i.pendente) { mostrarErro(f, `Escolha qual valor cobrar em "${i.dados().servico}".`); i.el.scrollIntoView({ block: 'center' }); return; }
    if (!(i.dados().valor > 0)) { mostrarErro(f, 'Digite o valor da mão de obra.', i.campos.valor); return; }
  }
  const conteudo = {
    data: hoje(), cliente: f.cliente.value.trim(), telefone: formatarTelefone(f.telefone.value),
    placa: f.placa.value.trim().toUpperCase(), ...carroEAno(), itens: itens.map((i) => i.dados())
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
  const total = somar(o.itens.map((i) => i.valor));
  pdfPronto = new File([gerarPdf(o, base.oficina).output('blob')],
    `Orcamento-${o.numero}.pdf`, { type: 'application/pdf' });
  $('#resumo').replaceChildren(
    criar('p', {}, criar('strong', { textContent: `Orçamento nº ${o.numero}` })),
    criar('p', { textContent: o.cliente }),
    criar('p', { textContent: [o.carro, o.ano, o.placa].filter(Boolean).join(', ') }),
    criar('ul', {}, ...o.itens.map((i) => criar('li', {}, criar('span', { textContent: i.servico }), criar('span', { textContent: reais(i.valor) }))),
      criar('li', {}, criar('strong', { textContent: 'Total' }), criar('strong', { textContent: reais(total) }))));
  $('#enviar-pdf').hidden = !(navigator.canShare && navigator.canShare({ files: [pdfPronto] }));
  ir('pronto');
}

// Modelo provisório. O definitivo será combinado depois.
function gerarPdf(o, oficina) {
  const doc = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4' });
  const [esq, dir] = [18, 192];
  let y = 24;
  const escrever = (texto, x, tamanho, estilo = 'normal', opcoes) => {
    doc.setFont('helvetica', estilo).setFontSize(tamanho).text(texto, x, y, opcoes);
  };

  doc.setTextColor(1, 37, 125);
  escrever(doc.setFontSize(20).splitTextToSize(oficina.nome || 'Oficina', 110)[0], esq, 20, 'bold');
  escrever(`Orçamento nº ${o.numero}`, dir, 13, 'bold', { align: 'right' });
  y += 7;
  doc.setTextColor(70);
  escrever(dataBrasil(o.data), dir, 10, 'normal', { align: 'right' });
  [oficina.telefone, oficina.endereco, oficina.cnpj && `CNPJ ${oficina.cnpj}`].filter(Boolean).forEach((linha) => {
    doc.setFontSize(10).splitTextToSize(linha, 120).forEach((l) => { escrever(l, esq, 10); y += 5; });
  });
  y += 4;
  doc.setDrawColor(1, 37, 125).setLineWidth(0.6).line(esq, y, dir, y);
  y += 10;

  doc.setTextColor(25);
  [['Cliente', o.cliente], ['Telefone', o.telefone], ['Carro', `${o.carro}, ano ${o.ano}`], ['Placa', o.placa]]
    .filter(([, v]) => v).forEach(([nome, v]) => {
      escrever(nome, esq, 11, 'bold');
      doc.setFont('helvetica', 'normal').splitTextToSize(v, 140).forEach((l) => { escrever(l, esq + 26, 11); y += 6.5; });
    });
  y += 8;

  escrever('Serviço', esq, 11, 'bold');
  escrever('Mão de obra', dir, 11, 'bold', { align: 'right' });
  y += 3;
  doc.setLineWidth(0.3).line(esq, y, dir, y);
  y += 7;
  o.itens.forEach((i) => {
    const linhas = doc.setFont('helvetica', 'normal').setFontSize(11).splitTextToSize(i.servico, 130);
    if (y + linhas.length * 5.5 > 275) { doc.addPage(); y = 24; }
    escrever(reais(i.valor), dir, 11, 'normal', { align: 'right' });
    linhas.forEach((l) => { escrever(l, esq, 11); y += 5.5; });
    doc.setDrawColor(200).setLineWidth(0.2).line(esq, y - 1.5, dir, y - 1.5);
    y += 4.5;
  });
  if (y > 250) { doc.addPage(); y = 24; }
  y += 4;
  escrever('Total da mão de obra', esq, 13, 'bold');
  escrever(reais(somar(o.itens.map((i) => i.valor))), dir, 15, 'bold', { align: 'right' });
  y += 12;
  doc.setTextColor(70);
  escrever('Este orçamento inclui somente a mão de obra. As peças são cobradas à parte.', esq, 10);
  if (Number(oficina.validade) > 0) {
    y += 6;
    escrever(`Válido por ${Number(oficina.validade)} dias.`, esq, 10);
  }
  return doc;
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

function listarOrcamentos() {
  const lista = formFim.orcamento;
  const atual = lista.value || lista.dataset.guardado || '';
  lista.replaceChildren(criar('option', { value: '', textContent: 'Escolher orçamento' }),
    ...base.orcamentos.map((o) => criar('option', { value: o.numero, textContent: `${o.numero} – ${o.cliente}, ${o.carro}` })));
  lista.value = base.orcamentos.some((o) => o.numero === atual) ? atual : '';
  $('#campo-orcamento').hidden = !base.orcamentos.length;
}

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
  formFim.orcamento.dataset.guardado = '';
  if (rascunho) {
    preencher(formFim, rascunho);
    formFim.orcamento.dataset.guardado = rascunho.orcamento;
  }
  somarFinalizado();
}

formFim.addEventListener('input', mudouFinalizado);
formFim.orcamento.addEventListener('change', () => {
  const o = base.orcamentos.find((x) => x.numero === formFim.orcamento.value);
  formFim.orcamento.dataset.guardado = '';
  if (o) {
    preencher(formFim, { cliente: o.cliente, telefone: o.telefone, placa: o.placa, carro: o.carro, ano: o.ano,
      servico: o.servicos, maoDeObra: o.maoDeObra === null ? '' : mostrarDinheiro(o.maoDeObra) });
  }
  mudouFinalizado();
});

formFim.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = formFim;
  const certo = conferir(f, [
    ['data', 'Escolha a data de finalização.', preenchido],
    ['cliente', 'Digite o nome do cliente.', preenchido],
    ['carro', 'Digite o carro com o motor.', preenchido],
    ['ano', 'Digite o ano com 4 números, ou deixe vazio.', (v) => v === '' || anoValido(v) !== null],
    ['servico', 'Digite o serviço feito.', preenchido],
    ['maoDeObra', 'Digite o valor da mão de obra.', valorPositivo],
    ['pecas', 'Confira o valor das peças, ou deixe vazio.', (v) => v === '' || lerDinheiro(v) !== null]
  ]);
  if (!certo) return;
  try {
    await salvar(f, 'finalizado', 'finalizar', {
      data: f.data.value, cliente: f.cliente.value.trim(), telefone: formatarTelefone(f.telefone.value),
      placa: f.placa.value.trim().toUpperCase(), carro: f.carro.value.trim(), ano: anoValido(f.ano.value.trim()),
      servico: f.servico.value.trim(), maoDeObra: lerDinheiro(f.maoDeObra.value), pecas: lerDinheiro(f.pecas.value),
      orcamento: f.orcamento.value || f.orcamento.dataset.guardado || null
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

/* ---------- Início ---------- */

preencher(formPreco, rascunhos.ler('preco') || {});
iniciarOrcamento(rascunhos.ler('orcamento'));
iniciarFinalizado(rascunhos.ler('finalizado'));
history.replaceState(null, '');
abrir('inicio');
if (localStorage.getItem('acesso')) atualizarBase();

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && localStorage.getItem('acesso')) atualizarBase();
});
window.addEventListener('online', () => {
  if (localStorage.getItem('acesso')) { avisar(''); atualizarBase(); }
});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
