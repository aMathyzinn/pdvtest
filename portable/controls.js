(function () {
  'use strict';
  var portable = window.PLPortable;
  function button(parent, label, handler) {
    var element = document.createElement('button');
    element.className = 'quiet';
    element.type = 'button';
    element.textContent = label;
    element.onclick = handler;
    parent.appendChild(element);
  }
  portable.backupControls = function (target, first) {
    var status = document.createElement('p');
    status.setAttribute('role', 'status');
    function error(reason) { status.textContent = reason.message || 'Falha ao acessar os dados locais.'; }
    if (!first) button(target, 'Exportar backup', function () { portable.backup().catch(error); });
    var label = document.createElement('label'), file = document.createElement('input');
    label.textContent = 'Restaurar backup do PDV (.sqlite)';
    file.type = 'file';
    file.accept = '.sqlite,application/octet-stream';
    file.onchange = function () {
      if (!file.files.length) return;
      if (!first && !window.confirm('Substituir os dados deste navegador pelos dados do backup?')) { file.value = ''; return; }
      file.disabled = true;
      portable.restore(file.files[0]).then(function () { location.reload(); }, function (reason) {
        file.disabled = false; file.value = ''; error(reason);
      });
    };
    label.appendChild(file);
    target.appendChild(label);
    target.appendChild(status);
  };
}());
