
/* =========================================================
   LES BEST À L'OUEST — MODULE V2.1
   Clients, chantiers, calendrier et exports
   ========================================================= */

(() => {
  'use strict';

  let clients = [];
  let clientsReady = false;

  const $ = id => document.getElementById(id);
  const esc21 = value => String(value ?? '').replace(/[&<>"']/g, c => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
  }[c]));

  function notify(message) {
    if (typeof toast === 'function') toast(message);
    else alert(message);
  }

  async function loadClients() {
    if (!window.db && typeof db === 'undefined') return;
    try {
      const result = await db.from('clients')
        .select('*')
        .order('name');

      if (result.error) throw result.error;
      clients = result.data || [];
      clientsReady = true;
      renderClients();
      updateClientPicker();
    } catch (error) {
      console.error('Chargement clients :', error);
      notify('Accès clients refusé. Vérifie les droits Supabase : ' + error.message);
    }
  }

  function renderClients() {
    const target = $('clientlist');
    if (!target) return;

    target.innerHTML = clients.length
      ? clients.map(client => `
        <article class="card">
          <h3>${esc21(client.name)}</h3>
          ${client.phone ? `<p>☎ ${esc21(client.phone)}</p>` : ''}
          ${client.address ? `<p>📍 ${esc21(client.address)}</p>` : ''}
          ${client.comment ? `<p>${esc21(client.comment)}</p>` : ''}
          <div class="card-actions">
            <button type="button" data-edit-client="${esc21(client.id)}">MODIFIER</button>
            <button type="button" data-delete-client="${esc21(client.id)}">SUPPRIMER</button>
          </div>
        </article>
      `).join('')
      : '<p class="muted">Aucun client enregistré.</p>';

    target.querySelectorAll('[data-edit-client]').forEach(button => {
      button.onclick = () => editClient(button.dataset.editClient);
    });

    target.querySelectorAll('[data-delete-client]').forEach(button => {
      button.onclick = () => deleteClient(button.dataset.deleteClient);
    });
  }

  function updateClientPicker() {
    const picker = $('jclient');
    if (!picker) return;

    const selected = picker.value;
    picker.innerHTML = '<option value="">Choisir un client…</option>' +
      clients.map(client =>
        `<option value="${esc21(client.id)}">${esc21(client.name)}</option>`
      ).join('') +
      '<option value="__new__">＋ Créer un nouveau client</option>';

    if (selected && clients.some(c => c.id === selected)) {
      picker.value = selected;
    }
  }

  
async function saveClient(existingId = null) {
  const name = $('clientNameInput')?.value.trim();
  if (!name) return notify('Le nom du client est obligatoire.');

  const payload = {
    name,
    phone: $('clientPhoneInput')?.value.trim() || null,
    address: $('clientAddressInput')?.value.trim() || null,
    comment: $('clientCommentInput')?.value.trim() || null
  };

  try {
    let request;

    if (existingId) {
      request = await db.from('clients')
        .update(payload)
        .eq('id', existingId);
    } else {
      payload.created_by = me.id;
      request = await db.from('clients')
        .insert(payload)
        .select('id')
        .single();
    }

    if (request.error) throw request.error;

    const savedId = existingId || request.data?.id;

    $('clientEditor').hidden = true;
    await loadClients();

    if (savedId && $('jclient')) {
      $('jclient').value = savedId;
      $('jaddress').value = payload.address || '';
    }

    notify(existingId ? 'Client modifié.' : 'Client ajouté et sélectionné.');

  } catch (error) {
    notify('Enregistrement impossible : ' + error.message);
  }
}
   

  function openClientEditor(client = null) {
    $('clientEditor').hidden = false;
    $('clientEditorTitle').textContent = client ? 'Modifier le client' : 'Nouveau client';
    $('clientNameInput').value = client?.name || '';
    $('clientPhoneInput').value = client?.phone || '';
    $('clientAddressInput').value = client?.address || '';
    $('clientCommentInput').value = client?.comment || '';
    $('clientSaveButton').onclick = () => saveClient(client?.id || null);
  }

  function editClient(id) {
    const client = clients.find(c => c.id === id);
    if (client) openClientEditor(client);
  }

  async function deleteClient(id) {
    const client = clients.find(c => c.id === id);
    if (!client) return;

    if (!confirm(
      `Supprimer le client ${client.name} ?\n\n` +
      'Les chantiers déjà enregistrés seront conservés.'
    )) return;

    try {
      const { error } = await db.from('clients')
        .delete().eq('id', id);

      if (error) throw error;
      notify('Client supprimé.');
      await loadClients();
    } catch (error) {
      notify('Suppression impossible : ' + error.message);
    }
  }

  function downloadFile(filename, content, type) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  }

  function csvCell(value) {
    return '"' + String(value ?? '').replace(/"/g, '""') + '"';
  }

  function exportClientsCSV() {
    const headers = ['Nom', 'Téléphone', 'Adresse', 'Commentaire'];
    const rows = clients.map(c => [
      c.name, c.phone, c.address, c.comment
    ]);

    const csv = '\uFEFF' + [headers, ...rows]
      .map(row => row.map(csvCell).join(';'))
      .join('\r\n');

    downloadFile('clients-best-a-l-ouest.csv', csv, 'text/csv;charset=utf-8');
  }

  async function exportFullBackup() {
    try {
      const tables = [
        'team_members',
        'clients',
        'availability',
        'jobs',
        'job_participants',
        'day_notes'
      ];

      const backup = {
        application: 'Les Best à l’Ouest',
        version: '2.1',
        exported_at: new Date().toISOString(),
        data: {}
      };

      for (const table of tables) {
        const { data, error } = await db.from(table).select('*');
        if (error) throw new Error(table + ' : ' + error.message);
        backup.data[table] = data || [];
      }

      downloadFile(
        'sauvegarde-best-a-l-ouest.json',
        JSON.stringify(backup, null, 2),
        'application/json;charset=utf-8'
      );

      notify('Sauvegarde téléchargée.');
    } catch (error) {
      notify('Sauvegarde impossible : ' + error.message);
    }
  }

  async function exportJobsCSV() {
    try {
      const { data, error } = await db.from('jobs')
        .select('*, clients(name)')
        .order('day');

      if (error) throw error;

      const headers = [
        'Date', 'Client', 'Chantier', 'Adresse',
        'Nombre de brebis', 'Commentaire', 'Statut'
      ];

      const rows = (data || []).map(job => [
        job.day,
        job.clients?.name || '',
        job.title,
        job.address,
        job.sheep_count,
        job.note,
        job.status
      ]);

      const csv = '\uFEFF' + [headers, ...rows]
        .map(row => row.map(csvCell).join(';'))
        .join('\r\n');

      downloadFile(
        'historique-chantiers.csv',
        csv,
        'text/csv;charset=utf-8'
      );
    } catch (error) {
      notify('Export impossible : ' + error.message);
    }
  }

  function addV21Interface() {
    const teamPanel = $('team');
    if (!teamPanel || $('v21Menu')) return;

    const menu = document.createElement('div');
    menu.id = 'v21Menu';
    menu.className = 'v21-menu';

    menu.innerHTML = `
      <div class="subhead"><h2>Outils V2.1</h2></div>

      <button type="button" id="openClients" class="secondary full">
        👥 CARNET CLIENTS
      </button>

      <button type="button" id="exportClients" class="secondary full">
        📄 EXPORTER LES CLIENTS (CSV)
      </button>

      <button type="button" id="exportJobs" class="secondary full">
        📋 EXPORTER LES CHANTIERS (CSV)
      </button>

      <button type="button" id="exportBackup" class="secondary full">
        💾 SAUVEGARDE COMPLÈTE (JSON)
      </button>

      <section id="clientsPanel" hidden>
        <h3>Mes clients</h3>
        <button type="button" id="newClient" class="primary full">
          ＋ NOUVEAU CLIENT
        </button>
        <div id="clientlist"></div>

        <div id="clientEditor" class="card" hidden>
          <h3 id="clientEditorTitle">Nouveau client</h3>
          <label>Nom du client *
            <input id="clientNameInput" required>
          </label>
          <label>Téléphone
            <input id="clientPhoneInput" type="tel">
          </label>
          <label>Adresse
            <input id="clientAddressInput">
          </label>
          <label>Commentaire
            <textarea id="clientCommentInput" rows="3"></textarea>
          </label>
          <button type="button" id="clientSaveButton" class="primary full">
            ENREGISTRER
          </button>
          <button type="button" id="clientCancelButton" class="secondary full">
            ANNULER
          </button>
        </div>
      </section>
    `;

    teamPanel.append(menu);

    $('openClients').onclick = async () => {
      $('clientsPanel').hidden = !$('clientsPanel').hidden;
      if (!$('clientsPanel').hidden) await loadClients();
    };

    $('newClient').onclick = () => openClientEditor();
    $('clientCancelButton').onclick = () => $('clientEditor').hidden = true;
    $('exportClients').onclick = exportClientsCSV;
    $('exportJobs').onclick = exportJobsCSV;
    $('exportBackup').onclick = exportFullBackup;
  }

  function addJobFields() {
    const jobPanel = $('job');
    if (!jobPanel || $('jclient')) return;

    const firstLabel = jobPanel.querySelector('label');
    if (!firstLabel) return;

    const block = document.createElement('div');
    block.id = 'v21JobFields';
    block.innerHTML = `
      <label>Client
        <select id="jclient">
          <option value="">Choisir un client…</option>
          <option value="__new__">＋ Créer un nouveau client</option>
        </select>
      </label>
      <label>Adresse du chantier
        <input id="jaddress" placeholder="Adresse complète">
      </label>
      <label>Nombre de brebis
        <input id="jsheepCount" type="number" min="0" step="1">
      </label>
      <button type="button" id="quickNewClient" class="secondary full">
        ＋ CRÉER UN CLIENT
      </button>
    `;

    firstLabel.after(block);

    $('jclient').onchange = () => {
  const selectedId = $('jclient').value;

  if (selectedId === '__new__') {
    openClientEditor();
    $('jclient').value = '';
    return;
  }

  const client = clients.find(c => c.id === selectedId);

  // Toujours effacer l'ancienne adresse avant de charger la nouvelle.
  $('jaddress').value = client?.address || '';
};

    $('quickNewClient').onclick = () => {
      openClientEditor();
      $('clientsPanel').hidden = false;
    };

    loadClients();
  }

function installJobCreationV21() {
  const button = $('createJob');
  if (!button || button._v21Installed) return;

  button._v21Installed = true;

  button.onclick = async () => {
    const title = $('jname').value.trim();
    const day = $('jdate').value;
    const clientId = $('jclient')?.value || null;
    const address = $('jaddress')?.value.trim() || null;
    const sheepRaw = $('jsheepCount')?.value.trim() || '';
    const sheepCount = sheepRaw === '' ? null : Number(sheepRaw);
    const note = $('jnote').value.trim();

    if (!title || !day) {
      return toast('Vérifie le nom et la date');
    }

    if (!me?.id) {
      return toast('Reconnecte-toi avant de proposer un chantier.');
    }

    if (
      sheepRaw !== '' &&
      (!Number.isInteger(sheepCount) || sheepCount < 0)
    ) {
      return toast('Vérifie le nombre de moutons.');
    }

    const proposerMode =
      document.querySelector('input[name="jobMode"]:checked')?.value === 'mandated'
        ? 'mandated'
        : 'participate';

    const selected = [
      ...new Set(
        [...document.querySelectorAll('#memberchecks input:checked')]
          .map(x => x.value)
          .filter(id => id && id !== me.id)
      )
    ];

    if (proposerMode === 'mandated' && selected.length === 0) {
      return toast('En mode mandaté, invite au moins un tondeur.');
    }

    button.disabled = true;
    button.textContent = 'ENVOI EN COURS…';

    try {
      const { data: job, error } = await db
        .from('jobs')
        .insert({
          created_by: me.id,
          title,
          day,
          start_time: '00:00',
          end_time: '23:59',
          note,
          proposer_mode: proposerMode,
          status: 'scheduled',
          client_id: clientId,
          address,
          sheep_count: sheepCount
        })
        .select()
        .single();

      if (error) {
        throw new Error('Création impossible : ' + error.message);
      }

      if (!job?.id) {
        throw new Error('Le chantier créé n’a pas été retourné par Supabase.');
      }

      const rows = [
        ...(proposerMode === 'participate'
          ? [{ job_id: job.id, user_id: me.id, status: 'accepted' }]
          : []),
        ...selected.map(user_id => ({
          job_id: job.id,
          user_id,
          status: 'invited'
        }))
      ];

      const result = await db.from('job_participants').insert(rows);

      if (result.error) {
        await db.from('jobs')
          .update({ status: 'cancelled' })
          .eq('id', job.id)
          .eq('created_by', me.id);

        throw new Error(
          'Chantier créé, mais invitations non enregistrées : ' +
          result.error.message
        );
      }

      toast('Chantier créé avec succès !');

      $('jname').value = '';
      $('jnote').value = '';
      if ($('jclient')) $('jclient').value = '';
      if ($('jaddress')) $('jaddress').value = '';
      if ($('jsheepCount')) $('jsheepCount').value = '';

      document.querySelector(
        'input[name="jobMode"][value="participate"]'
      ).checked = true;

      showPanel('');
      await refresh();

    } catch (error) {
      toast(error.message || 'Erreur lors de la création du chantier.');
    } finally {
      button.disabled = false;
      button.innerHTML = 'ENVOYER LES INVITATIONS <span>→</span>';
    }
  };
  }
   
  function addCalendarJobSummary() {
    if (typeof drawCalendar !== 'function' || drawCalendar._v21) return;

    const original = drawCalendar;

    function enhancedDrawCalendar(...args) {
      original.apply(this, args);

      document.querySelectorAll('#calendar .day').forEach(cell => {
        const dayNumber = Number(cell.querySelector('.num')?.textContent);
        if (!dayNumber) return;

        const label = $('weeklabel')?.textContent || '';
        const parts = label.split(' ');
        const monthName = parts[0];
        const year = Number(parts[1]);
        const monthIndex = [
          'janvier','février','mars','avril','mai','juin',
          'juillet','août','septembre','octobre','novembre','décembre'
        ].indexOf(monthName.toLowerCase());

        if (monthIndex < 0 || !year) return;

        const date = new Date(year, monthIndex, dayNumber);
        const iso = [
          date.getFullYear(),
          String(date.getMonth() + 1).padStart(2, '0'),
          String(date.getDate()).padStart(2, '0')
        ].join('-');

        const todaysJobs = jobs.filter(j =>
          j.day === iso && j.status !== 'cancelled'
        );

        if (!todaysJobs.length) return;

        const chip = document.createElement('div');
        chip.className = 'v21-job-chip';
        chip.textContent = '🐑 ' + todaysJobs.length + ' chantier' +
          (todaysJobs.length > 1 ? 's' : '');
        chip.title = todaysJobs.map(j => j.title).join(' · ');
        cell.append(chip);
      });
    }

    enhancedDrawCalendar._v21 = true;
    window.drawCalendar = enhancedDrawCalendar;
  }

  function install() {
    addV21Interface();
    addJobFields();
    installJobCreationV21(); 
    addCalendarJobSummary();

    const oldRefresh = window.refresh;
    if (typeof oldRefresh === 'function' && !oldRefresh._v21) {
      const wrapped = async function(...args) {
        const result = await oldRefresh.apply(this, args);
        await loadClients();
        return result;
      };
      wrapped._v21 = true;
      window.refresh = wrapped;
    }
  }

  // Les fonctions de l'application doivent être disponibles avant installation.
  const wait = setInterval(() => {
    if (typeof db !== 'undefined' && typeof me !== 'undefined') {
      clearInterval(wait);
      install();
    }
  }, 300);

  // Expose les outils pour les étapes suivantes de la V2.1.
  window.FAB_V21 = {
    loadClients,
    exportClientsCSV,
    exportJobsCSV,
    exportFullBackup
  };
})();
                             
