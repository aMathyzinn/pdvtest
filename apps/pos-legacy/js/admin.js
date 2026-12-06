window.PLAdmin = function (pos) {
  'use strict';
  var browserStorage = window.PLOffline.storage;
  var api = pos.api, node = pos.node, money = pos.money, panel, status, view, source, tab, request = 0;
  var stockRequest;
  function append(target, tag, value, css) {
    var element = node(tag, css || '', value);
    target.appendChild(element);
    return element;
  }
  function button(target, name, callback) {
    var element = append(target, 'button', name, 'quiet');
    element.type = 'button';
    element.onclick = callback;
    return element;
  }
  function form(target, title, submit, send) {
    var element = append(target, 'form', undefined, 'inline-form finance-form');
    if (title) append(element, 'h2', title);
    var body = append(element, 'div');
    var control = append(element, 'button', submit, 'primary');
    element.onsubmit = function (event) {
      event.preventDefault();
      if (!control.disabled) send(control);
    };
    return body;
  }
  function field(parent, name, value, limit, type) {
    var label = append(parent, 'label', name, 'field');
    var input = append(label, 'input');
    input.type = type || 'text';
    input.maxLength = limit || 100;
    input.value = value === null || value === undefined ? '' : value;
    return input;
  }
  function checkbox(parent, name, value) {
    var label = append(parent, 'label', undefined, 'check');
    var input = append(label, 'input');
    input.type = 'checkbox';
    input.checked = !!value;
    label.appendChild(document.createTextNode(' ' + name));
    return input;
  }
  function select(parent, name, options, value) {
    var label = append(parent, 'label', name, 'field'), control = append(label, 'select');
    control.setAttribute('aria-label', name);
    options.forEach(function (option) {
      var element = append(control, 'option', option[1]);
      element.value = option[0];
    });
    if (value !== undefined && value !== null) control.value = value;
    return control;
  }
  function lookup(data, id) {
    return data.filter(function (entry) { return entry.id === Number(id); })[0];
  }
  function choices(data, empty) {
    return (empty ? [['',empty]] : []).concat(data.map(function (row) { return [row.id,row.name]; }));
  }
  function number(value, decimals) {
    var parts = value.trim().match(/^(-?\d{1,8})(?:[.,](\d{1,3}))?$/);
    if (!parts || (parts[2] || '').length > decimals) return null;
    var sign = parts[1].charAt(0) === '-' ? -1 : 1;
    return Number(parts[1]) * Math.pow(10, decimals) + sign * Number(((parts[2] || '') + '000').slice(0,decimals));
  }
  function format(value, decimals) {
    if (value === null || value === undefined) return '';
    return (value / Math.pow(10,decimals)).toFixed(decimals).replace('.',',');
  }
  function save(path, data, control, method, key, done) {
    control.disabled = true;
    status.textContent = 'Salvando…';
    var ticket = request;
    api(method || 'POST', path, data, function (code, result) {
      control.disabled = false;
      if (ticket !== request) return;
      if (code !== 200) {
        status.textContent = pos.message(result, 'Falha de conexão. Verifique o registro antes de repetir.');
        return;
      }
      status.textContent = 'Registro salvo.';
      if (path.indexOf('/admin/catalog/') === 0 || path.indexOf('/admin/assets/') === 0 || /\/modifiers$/.test(path)) pos.refreshMenu();
      if (done) done(result);
      else load(view, tab);
    }, key);
  }
  function stockSave(data, control) {
    var json = JSON.stringify(data), storageKey = 'pl-stock-pending-' + pos.userId();
    var key;
    try {
      var previous = JSON.parse(browserStorage().getItem(storageKey));
      if (previous && previous.data === json) key = previous.key;
    } catch (ignore) {}
    if (!key) key = 'stock-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + '-' + Math.random().toString(36).slice(2);
    try { browserStorage().setItem(storageKey, JSON.stringify({ key: key, data: json })); } catch (ignore) {}
    stockRequest = key;
    save('/admin/stock', data, control, 'POST', key, function () {
      if (stockRequest === key) {
        try { browserStorage().removeItem(storageKey); } catch (ignore) {}
      }
      load(view, tab);
    });
  }
  function upload(parent, kind, getId) {
    if (!window.FileReader) {
      append(parent, 'p', 'Abra a Gestão em um navegador atualizado para enviar imagens.', 'draft-note');
      return;
    }
    var file;
    var body = form(parent, null, 'Enviar imagem', function (control) {
      var selected = file.files && file.files[0], productId = getId();
      if (!selected || selected.size > 409600 || (kind === 'product' && !productId)) {
        status.textContent = 'Selecione um cadastro existente e uma imagem JPEG ou PNG de até 400 KB.';
        return;
      }
      var reader = new FileReader();
      reader.onload = function () {
        var result = String(reader.result);
        save('/admin/assets/' + kind, { productId: productId, base64: result.slice(result.indexOf(',') + 1) }, control);
      };
      reader.onerror = function () { status.textContent = 'Não foi possível ler a imagem.'; };
      reader.readAsDataURL(selected);
    });
    file = field(body, 'Imagem JPEG ou PNG', '', 100, 'file');
    file.accept = 'image/jpeg,image/png';
  }
  function catalog(data, type, target) {
    var list = type === 'category' ? data.categories : data[type + 's'], editor = append(target,'div');
    var picker = select(target, 'Selecionar cadastro', choices(list, 'Novo cadastro'));
    target.insertBefore(picker.parentNode,editor);
    function render() {
      editor.textContent = '';
      var item = lookup(list,picker.value) || {};
      var name, price, active, favorite, sku, category, position, addonInputs = [];
      var body = form(editor, null, 'Salvar cadastro', function (control) {
        var payload = { id: item.id || null, name: name.value };
        if (type === 'category') payload.position = number(position.value,0);
        else {
          payload.priceCents = number(price.value,2);
          payload.active = active.checked;
        }
        if (type === 'product') {
          payload.sku = sku.value;
          payload.categoryId = Number(category.value);
          payload.favorite = favorite.checked;
          payload.addonIds = addonInputs.filter(function (entry) { return entry.check.checked; }).map(function (entry) { return entry.id; });
        }
        save('/admin/catalog/' + type,payload,control);
      });
      name = field(body,'Nome',item.name);
      if (type === 'category') position = field(body,'Posição no cardápio',item.position === undefined ? 0 : item.position,3);
      else {
        price = field(body,'Preço em reais',format(item.priceCents,2),14);
        active = checkbox(body,'Disponível para venda',item.active !== 0);
      }
      if (type !== 'product') return;
      sku = field(body,'Código (letras minúsculas, números e hífens)',item.sku,50);
      category = select(body,'Categoria',choices(data.categories,'Selecione'),item.categoryId);
      favorite = checkbox(body,'Mostrar em Favoritos',item.favorite);
      var added = data.productAddons.filter(function (row) { return row.productId === item.id; }).map(function (row) { return row.addonId; });
      if (data.addons.length) append(body,'h3','Adicionais permitidos');
      data.addons.forEach(function (addon) {
        addonInputs.push({ id:addon.id, check:checkbox(body,addon.name,added.indexOf(addon.id) !== -1) });
      });
      if (!item.id) return;
      if (item.image) {
        var preview = append(editor,'img',undefined,'asset-preview');
        preview.src = window.PLPortable ? window.PLPortable.image(item.image) : item.image;
        preview.alt = 'Imagem atual de ' + item.name;
      }
      upload(editor,'product',function () { return item.id; });
      var modifiers;
      var modifierForm = form(editor,'Ingredientes removíveis','Salvar ingredientes removíveis',function (control) {
        save('/admin/products/' + item.id + '/modifiers',{ names:modifiers.value.split('\n').map(function (name) {
          return name.trim();
        }).filter(Boolean) },control,'PUT');
      });
      var label = append(modifierForm,'label','Um nome por linha','field');
      modifiers = append(label,'textarea');
      modifiers.value = data.modifiers.filter(function (row) { return row.productId === item.id; }).map(function (row) { return row.name; }).join('\n');
    }
    picker.onchange = render;
    render();
  }
  function brand(data,target) {
    var name, reset;
    var body = form(target,'Identidade do estabelecimento','Salvar marca',function (control) {
      save('/admin/catalog/brand',{ name:name.value,resetLogo:reset.checked },control);
    });
    name = field(body,'Nome do estabelecimento',data.settings.brand_name,60);
    reset = checkbox(body,'Usar a logo inicial');
    var preview = append(target,'img',undefined,'asset-preview');
    preview.alt = 'Logo atual';
    preview.src = window.PLPortable ? window.PLPortable.image(data.settings.brand_logo) : data.settings.brand_logo;
    upload(target,'brand',function () { return null; });
  }
  function users(data,target) {
    var picker = select(target,'Conta', [['','Nova conta']].concat(data.users.map(function (user) { return [user.id,user.displayName + ' · ' + user.username]; })));
    var editor = append(target,'div');
    function render() {
      editor.textContent = '';
      var item = lookup(data.users,picker.value) || {};
      var name, username, password, role, active;
      var body = form(editor,null,'Salvar conta',function (control) {
        save('/admin/user-accounts',{ id:item.id || null,username:username.value.trim().toLowerCase(),displayName:name.value,
          password:password.value,role:role.value,active:active.checked },control);
      });
      name = field(body,'Nome',item.displayName,80);
      username = field(body,'Login',item.username,40);
      password = field(body,item.id ? 'Nova senha (opcional)' : 'Senha',null,200,'password');
      password.autocomplete = 'new-password';
      role = select(body,'Perfil',[['operator','Operador'],['admin','Administrador']],item.role);
      active = checkbox(body,'Conta ativa',item.active !== 0);
    }
    picker.onchange = render;
    render();
  }
  function backupPanel(target) {
    if (window.PLPortable) return window.PLPortable.backupControls(target, false);
    var ticket = request;
    form(target,'Cópia do banco','Gerar backup agora',function (control) { save('/admin/backups',{},control); });
    api('GET','/admin/backups',null,function (code,data) {
      if (ticket !== request) return;
      if (code !== 200) { status.textContent = pos.message(data,'Backups indisponíveis.'); return; }
      if (!data.backups.length) append(target,'p','Ainda não há cópias disponíveis.','draft-note');
      data.backups.forEach(function (entry) {
        var link = append(target,'a',entry.name + ' · ' + Math.ceil(entry.size / 1024) + ' KB','quiet export-link');
        link.href = '/api/v1/admin/backups/' + encodeURIComponent(entry.name);
      });
    });
  }
  function suppliers(data,target) {
    var picker = select(target,'Fornecedor',choices(data.suppliers,'Novo fornecedor'));
    var editor = append(target,'div');
    function render() {
      editor.textContent = '';
      var item = lookup(data.suppliers,picker.value) || {}, name, contact;
      var body = form(editor,null,'Salvar fornecedor',function (control) {
        stockSave({ action:'supplier',id:item.id || null,name:name.value,contact:contact.value },control);
      });
      name = field(body,'Nome',item.name);
      contact = field(body,'Contato (opcional)',item.contact,150);
    }
    picker.onchange = render;
    render();
  }
  function ingredients(data,target) {
    var picker = select(target,'Ingrediente',choices(data.ingredients,'Novo ingrediente'));
    var editor = append(target,'div');
    function render() {
      editor.textContent = '';
      var item = lookup(data.ingredients,picker.value) || {}, name, unit, min, cost, supplier;
      var body = form(editor,null,'Salvar ingrediente',function (control) {
        var minValue = number(min.value,3), costValue = cost.value.trim() ? number(cost.value,2) : null;
        if (minValue === null || (cost.value.trim() && costValue === null)) {
          status.textContent = 'Informe o estoque mínimo e o custo em formato numérico.';
          return;
        }
        stockSave({ action:'ingredient',id:item.id || null,name:name.value,unit:unit.value,minimumMilli:minValue,
          unitCostCents:costValue,supplierId:supplier.value ? Number(supplier.value) : null },control);
      });
      name = field(body,'Nome',item.name);
      unit = field(body,'Unidade de medida',item.unit,20);
      min = field(body,'Estoque mínimo',format(item.minimumMilli || 0,3),14);
      cost = field(body,'Custo por unidade de medida em reais (opcional)',format(item.unitCostCents,2),14);
      supplier = select(body,'Fornecedor',choices(data.suppliers,'Sem fornecedor'),item.supplierId);
    }
    picker.onchange = render;
    render();
    if (!data.ingredients.length) return;
    append(target,'h2','Saldos de estoque');
    var table = append(target,'div',undefined,'finance-table-wrap'), results = append(table,'table',undefined,'finance-table');
    var header = append(append(results,'thead'),'tr'), body = append(results,'tbody');
    ['Ingrediente','Saldo','Estoque mínimo','Situação'].forEach(function (name) { append(header,'th',name); });
    data.ingredients.forEach(function (item) {
      var row = append(body,'tr');
      [item.name,format(item.quantityMilli,3) + ' ' + item.unit,format(item.minimumMilli,3) + ' ' + item.unit,
        item.quantityMilli <= item.minimumMilli ? 'Estoque baixo' : 'Disponível'].forEach(function (value) { append(row,'td',value); });
    });
  }
  function stockMoves(data,target) {
    var ingredient, kind, quantity, note;
    var body = form(target,'Movimentar ingrediente','Registrar movimentação',function (control) {
      stockSave({ action:'move',id:Number(ingredient.value),kind:kind.value,quantityMilli:number(quantity.value,3),note:note.value },control);
    });
    ingredient = select(body,'Ingrediente',choices(data.ingredients,'Selecione'));
    kind = select(body,'Movimentação',[['entry','Entrada'],['adjustment','Ajuste para o saldo informado'],['loss','Perda ou desperdício']]);
    quantity = field(body,'Quantidade na unidade cadastrada','',14);
    note = field(body,'Motivo','',250);
    append(target,'h2','Movimentações recentes');
    var table = append(target,'div',undefined,'finance-table-wrap'), results = append(table,'table',undefined,'finance-table');
    var header = append(append(results,'thead'),'tr'), list = append(results,'tbody');
    var names = { entry:'Entrada',adjustment:'Ajuste',loss:'Perda',prepare:'Preparo' };
    ['Data','Ingrediente','Tipo','Variação','Saldo','Motivo'].forEach(function (name) { append(header,'th',name); });
    data.movements.forEach(function (entry) {
      var row = append(list,'tr');
      [new Date(Date.parse(entry.createdAt)).toLocaleString('pt-BR'),entry.name,names[entry.kind],format(entry.deltaMilli,3),
        format(entry.balanceMilli,3) + ' ' + entry.unit,entry.note].forEach(function (value) { append(row,'td',value); });
    });
  }
  function recipes(data,target) {
    var kind = select(target,'Tipo de ficha',[['product','Produto'],['addon','Adicional']]);
    var pickerArea = append(target,'div'), editor = append(target,'div');
    function renderPicker() {
      pickerArea.textContent = '';
      var items = kind.value === 'product' ? data.products : data.addons;
      var picker = select(pickerArea,'Cadastro',choices(items,'Selecione'));
      function render() {
        editor.textContent = '';
        var item = lookup(items,picker.value);
        if (!item) return;
        if (kind.value === 'product') {
          append(editor,'p',item.costCents === null ? 'Custo ainda indisponível.' :
            'Custo ' + money(item.costCents) + ' · Margem bruta ' + money(item.marginCents));
          if (item.capacity !== null) append(editor,'p','Capacidade estimada com o estoque atual: ' + item.capacity + ' unidades.');
        }
        var rows = [];
        var formBody = form(editor,null,'Salvar ficha técnica',function (control) {
          stockSave({ action:'recipe',id:item.id,kind:kind.value,items:rows.map(function (row) {
            return { ingredientId:Number(row.ingredient.value), quantityMilli:number(row.quantity.value,3),
              modifierId:row.modifier && row.modifier.value ? Number(row.modifier.value) : null };
          }) },control);
        });
        var list = append(formBody,'div');
        var modifiers = kind.value === 'product' ? data.modifiers.filter(function (row) { return row.productId === item.id; }) : [];
        function add(recipe) {
          if (rows.length >= 50) return;
          var line = append(list,'fieldset'), entry = {};
          entry.ingredient = select(line,'Ingrediente',choices(data.ingredients,'Selecione'),recipe.ingredientId);
          entry.quantity = field(line,'Quantidade por unidade',format(recipe.quantityMilli,3),14);
          if (modifiers.length) entry.modifier = select(line,'Remoção associada',choices(modifiers,'Sempre utilizar'),recipe.modifierId);
          button(line,'Remover ingrediente',function () {
            rows.splice(rows.indexOf(entry),1);
            list.removeChild(line);
          });
          rows.push(entry);
        }
        item.recipe.forEach(add);
        button(formBody,'Adicionar ingrediente',function () { add({}); });
      }
      picker.onchange = render;
      render();
    }
    kind.onchange = renderPicker;
    renderPicker();
  }
  function policy(data,target) {
    var enabled;
    var body = form(target,'Disponibilidade de estoque','Salvar regra',function (control) {
      stockSave({ action:'policy',blockNegative:enabled.checked },control);
    });
    enabled = checkbox(body,'Bloquear vendas e preparo quando faltar ingrediente cadastrado',data.blockNegative);
    append(body,'p','A baixa acontece quando a cozinha marca a unidade como pronta. Uma unidade já preparada e cancelada continua consumindo os ingredientes.','draft-note');
  }
  var stockTabs = [['ingredients','Ingredientes',ingredients],['moves','Movimentações',stockMoves],['recipes','Fichas técnicas',recipes],
    ['suppliers','Fornecedores',suppliers],['policy','Regras',policy]];
  var configTabs = [['product','Produtos'],['category','Categorias'],['addon','Adicionais'],['brand','Marca'],['users','Usuários'],['backup','Backups']];
  function load(next, current) {
    var ticket = ++request;
    view = next;
    tab = current || (view === 'stock' ? 'ingredients' : 'product');
    panel.textContent = '';
    var tabs = append(panel,'div',undefined,'actions');
    var active = view === 'stock' ? stockTabs : configTabs;
    var section = append(panel,'section',undefined,'finance-section');
    active.forEach(function (entry) {
      button(tabs,entry[1],function () { status.textContent = ''; load(next, entry[0]); })
        .setAttribute('aria-pressed', String(tab === entry[0]));
    });
    if (tab === 'backup') return backupPanel(section);
    api('GET',view === 'stock' ? '/admin/stock' : '/admin/config',null,function (code,data) {
      if (ticket !== request) return;
      if (code !== 200) { status.textContent = pos.message(data,'Dados indisponíveis.'); return; }
      source = data;
      if (view === 'stock') active.forEach(function (entry) { if (entry[0] === tab) entry[2](source,section); });
      else if (tab === 'brand') brand(source,section);
      else if (tab === 'users') users(source,section);
      else catalog(source,tab,section);
    });
  }
  return {
    enter: function (next) { panel = document.getElementById('operations-list'); status = document.getElementById('operations-status'); load(next); },
    leave: function () { request++; }
  };
};
