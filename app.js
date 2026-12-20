
const C = window.FAB_CONFIG;
// MODE ÉQUIPE : aucun compte administrateur ni identifiant Fabien fixe.
let db, me, myProfile=null, members=[], availability=[], jobs=[], participants=[], dayNotes=[], monthOffset=0, selectedDay=null, channel=null;
// V2 : chaque membre possède sa propre disponibilité pour chaque journée.

// Suivi des invitations déjà vues : initialisé avant le premier refresh().
let invitesLoadedOnce=false;
let seenInviteIds=new Set();

const $ = id => document.getElementById(id);
const dateISO = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const today = () => { const d=new Date(); d.setHours(0,0,0,0); return d; };
const monday = d => { d=new Date(d); d.setDate(d.getDate()-(d.getDay()+6)%7); return d; };
const esc = s => String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function noteHtml(value) {
  const raw=String(value??'');
  const safe=esc(raw);
  // Un point GPS saisi dans le commentaire (ex. GPS: 46.12345, -1.23456)
  // devient un lien Maps ; aucune position n'est collectée automatiquement.
  const pattern=/(?:GPS\s*:\s*)?(-?\d{1,2}\.\d{4,})\s*[,; ]\s*(-?\d{1,3}\.\d{4,})/i;
  const match=raw.match(pattern);
  if(!match)return safe;
  const lat=Number(match[1]),lng=Number(match[2]);
  if(!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180)return safe;
  const url=`https://www.google.com/maps?q=${lat},${lng}`;
  const escapedUrl=esc(url);
  const escapedCoords=esc(match[0]);
  return safe.replace(escapedCoords,`<a class="gps-map-link" href="${escapedUrl}" target="_blank" rel="noopener">📍 ${escapedCoords} · Ouvrir Maps</a>`);
}


function toast(t) {
  $('toast').textContent=t;
  $('toast').style.display='block';
  setTimeout(()=>$('toast').style.display='none',2600);
}

function showPanel(id) {
  ['availability','job','requests','team','daynotePanel'].forEach(x=>$(x).hidden=x!==id);
  const home=!id || id==='calendar';
  const actionSection=document.querySelector('.action-section');
  if(actionSection) actionSection.hidden=!home;
  const upcomingSection=document.querySelector('.upcoming');
  if(upcomingSection) upcomingSection.hidden=!home;
}

function memberName(id) {
  if(id===me?.id && myProfile?.display_name) return myProfile.display_name;
  return members.find(m=>m.user_id===id)?.display_name||'Tondeur';
}

function jobConfirmed(jobId) {
  const rows=participants.filter(p=>p.job_id===jobId);
  // Le créateur est accepté d'office, mais les invités doivent tous répondre
  // positivement avant que le chantier soit affiché comme confirmé en bleu.
  return rows.length>0 && rows.every(p=>p.status==='accepted');
}

function dayStatus(uid,day) {
  // Un chantier accepté ne bloque que le tondeur qui l'a accepté.
  const confirmed=jobs.some(j=>j.day===day&&j.status!=='cancelled'&&participants.some(p=>p.job_id===j.id&&p.user_id===uid&&p.status==='accepted'));
  if(confirmed)return 'busy';
  const own=availability.find(a=>a.day===day&&a.user_id===uid);
  if(own)return own.status||'available';
  return 'available';
}

function dayLimitLetter(day,uid) {
  const record=availability.find(a=>a.day===day&&a.user_id===uid);
  const value=(record?.note||'').trim().toUpperCase();
  return value==='S'?'S':'M';
}

function acceptedNames(day) {
  const names=[];
  jobs.filter(j=>j.day===day&&j.status!=='cancelled').forEach(j=>participants.filter(p=>p.job_id===j.id&&p.status==='accepted').forEach(p=>{
    const name=memberName(p.user_id); if(!names.includes(name))names.push(name);
  }));
  return names;
}

async function init() {
  try {
    if(!C || !C.SUPABASE_URL || C.SUPABASE_URL.includes('VOTRE-')) {
      $('msg').textContent='Configure Supabase dans config.js avant la mise en service.';
      return;
    }

    db=supabase.createClient(C.SUPABASE_URL,C.SUPABASE_ANON_KEY,{
      auth:{persistSession:true,autoRefreshToken:true}
    });

    const {data:{session},error}=await db.auth.getSession();
    if(error) throw error;

    if(session) {
      const {data:profile,error:profileError}=await db
        .from('team_members').select('display_name')
        .eq('user_id',session.user.id).maybeSingle();
      if(profileError) throw profileError;
      if(profile) {
        $('memberName').value=profile.display_name || '';
        $('loginTitle').textContent='Content de te revoir !';
        $('loginIntro').textContent='Entre ton code PIN pour ouvrir le planning.';
        $('loginBtn').textContent='OUVRIR LE PLANNING →';
      }
    }

    // La session Auth persistante est créée après vérification serveur du PIN.
    db.auth.onAuthStateChange((event)=>{
      if(event==='SIGNED_OUT') {
        me=null;
        myProfile=null;
        location.reload();
      }
    });
  } catch(e) {
    $('msg').textContent='Erreur de démarrage : '+(e.message||e);
  }
}

async function enter(user) {
  me=user;
  $('login').hidden=true;
  $('app').hidden=false;
  $('logout').hidden=false;
  await refresh();
  subscribeRealtime();
}

async function refresh() {
  const from=dateISO(today()),to=new Date(today());
  to.setDate(to.getDate()+60);

  const {data:ownProfile,error:ownProfileError}=await db
    .from('team_members').select('user_id,display_name,active')
    .eq('user_id',me.id).maybeSingle();
  if(ownProfileError) {
    toast('Impossible de lire ton profil : '+ownProfileError.message);
    return;
  }
  myProfile=ownProfile;
  if(myProfile?.display_name && $('myname')) {
  $('myname').textContent = myProfile.display_name;
  }
  if(!myProfile || myProfile.active===false) {
    toast('Ton accès à cette équipe a été désactivé ou ton profil est introuvable.');
    await db.auth.signOut();
    return;
  }

  const [m,a,j,p,n]=await Promise.all([
    db.from('team_members').select('*').order('display_name'),
    db.from('availability').select('*').gte('day',from).lte('day',dateISO(to)),
    db.from('jobs').select('*').gte('day',from).lte('day',dateISO(to)).order('day'),
    db.from('job_participants').select('*'),
    db.from('day_notes').select('*').gte('day',from).lte('day',dateISO(to))
  ]);

  for(const [name,res] of [['équipe',m],['disponibilités individuelles',a],['chantiers',j],['participants',p],['commentaires',n]]) {
    if(res.error) {
      toast('Erreur '+name+': '+res.error.message);
      return;
    }
  }

  members=(m.data||[]).filter(x=>x.active!==false);
  availability=a.data||[];
  jobs=j.data||[];
  participants=p.data||[];
  dayNotes=n.data||[];

  const pendingInvites=participants.filter(x=>x.user_id===me.id&&x.status==='invited');
  const pendingIds=new Set(pendingInvites.map(x=>x.id));
  if(invitesLoadedOnce) {
    const fresh=pendingInvites.filter(x=>!seenInviteIds.has(x.id));
    if(fresh.length) {
      toast(fresh.length===1?'Nouvelle invitation de chantier reçue !':fresh.length+' nouvelles invitations reçues !');
    }
  } else if(pendingInvites.length) {
    toast('Tu as '+pendingInvites.length+' invitation(s) à confirmer.');
  }
  seenInviteIds=pendingIds;
  invitesLoadedOnce=true;

  const mine=members.find(x=>x.user_id===me.id)||myProfile;
  $('myname').textContent=mine?.display_name||'Profil introuvable';
  render();
  renderTeam();
}

function subscribeRealtime() {
  if(channel)db.removeChannel(channel);

  channel=db.channel('fab-planning-live')
    .on('postgres_changes',{event:'*',schema:'public',table:'team_members'},()=>refresh())
    .on('postgres_changes',{event:'*',schema:'public',table:'availability'},()=>refresh())
    .on('postgres_changes',{event:'*',schema:'public',table:'jobs'},()=>refresh())
    .on('postgres_changes',{event:'*',schema:'public',table:'job_participants'},()=>refresh())
    .on('postgres_changes',{event:'*',schema:'public',table:'day_notes'},()=>refresh())
    .subscribe(status=>{
      if(status==='SUBSCRIBED')toast('Synchronisation en direct activée');
    });
}

function render() {
  drawCalendar();
  renderRequests();
  renderJobs();
  const pending=participants.filter(p=>p.user_id===me.id&&p.status==='invited').length;
  $('statpending').textContent=pending;
  ['pendingBadge','pendingMenuBadge'].forEach(id=>{
    const badge=$(id);
    if(badge) {
      badge.textContent=pending;
      badge.hidden=pending===0;
    }
  });
  const pendingCard=$('pendingCard');
  if(pendingCard) {
    pendingCard.classList.toggle('has-pending',pending>0);
    pendingCard.setAttribute('aria-label',pending+' invitation(s) à voir');
  }
  const day=dateISO(today());
  $('statfree').textContent=['available','limited'].includes(dayStatus(me.id,day))?'1':'0';
}

function drawCalendar() {
  const base=today();
  const month=new Date(base.getFullYear(),base.getMonth()+monthOffset,1);
  const year=month.getFullYear();
  const monthIndex=month.getMonth();
  const firstDay=new Date(year,monthIndex,1);
  const lastDay=new Date(year,monthIndex+1,0);
  const offset=(firstDay.getDay()+6)%7;
  const totalCells=Math.ceil((offset+lastDay.getDate())/7)*7;

  $('weeklabel').textContent=month.toLocaleDateString('fr-FR',{month:'long',year:'numeric'});
  $('calendar').innerHTML='';
  $('calendar').style.gridTemplateColumns='repeat(7,minmax(0,1fr))';

  ['LUN.','MAR.','MER.','JEU.','VEN.','SAM.','DIM.'].forEach(name=>{
    const head=document.createElement('div');
    head.className='calendar-weekday';
    head.textContent=name;
    $('calendar').append(head);
  });

  for(let cell=0;cell<totalCells;cell++) {
    const dayNumber=cell-offset+1;
    if(dayNumber<1 || dayNumber>lastDay.getDate()) {
      const blank=document.createElement('div');
      blank.className='day-empty';
      $('calendar').append(blank);
      continue;
    }

    const d=new Date(year,monthIndex,dayNumber);
    const iso=dateISO(d);
    const el=document.createElement('div');
    el.className='day'+(iso===dateISO(today())?' today':'')+(iso===selectedDay?' selected':'');
    el.innerHTML=`<div class="num">${dayNumber}</div>`;

    // Trois lignes indépendantes : chaque couleur correspond au membre concerné.
    const teamRows=document.createElement('div');
    teamRows.className='day-team-rows';
    members.forEach(member=>{
      const status=dayStatus(member.user_id,iso);
      const pill=document.createElement('div');
      const first=(member.display_name||'?').trim().split(/\s+/)[0];
      const initial=first.charAt(0).toUpperCase()||'?';
      const letter=status==='limited'?' '+dayLimitLetter(iso,member.user_id):'';
      pill.className='day-person-row '+({available:'is-available',limited:'is-limited',unavailable:'is-unavailable',busy:'is-busy'}[status]||'is-unknown');
      pill.textContent=initial+letter;
      pill.title=(member.display_name||'Tondeur')+' : '+({available:'Disponible',limited:'Limité '+(letter===' S'?'le soir':'le matin'),unavailable:'Indisponible',busy:'Chantier confirmé'}[status]||'Non renseigné');
      teamRows.append(pill);
    });
    el.append(teamRows);

    if(dayNotes.some(n=>n.day===iso)) {
      const chip=document.createElement('div');
      chip.className='daynote-chip';
      chip.textContent='✎ Note';
      el.append(chip);
    }

    el.onclick=()=>openDayActions(iso);
    $('calendar').append(el);
  }

  $('range30').classList.add('active');
}
function openDayActions(day) {
  selectedDay=day;
  const label=new Date(day+'T12:00:00').toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long'});
  $('dayActionTitle').textContent=label;
  const jobsToday=jobs.filter(j=>j.day===day&&j.status!=='cancelled');
  $('dayJobsPreview').innerHTML=jobsToday.length?'<b>Chantiers prévus</b>'+jobsToday.map(j=>{
    const rows=participants.filter(p=>p.job_id===j.id);
    const accepted=rows.filter(p=>p.status==='accepted').map(p=>memberName(p.user_id));
    const waiting=rows.filter(p=>p.status==='invited').map(p=>memberName(p.user_id));
    const declined=rows.filter(p=>p.status==='declined').map(p=>memberName(p.user_id));
    const state=jobConfirmed(j.id)?'CHANTIER CONFIRMÉ':'EN ATTENTE DE RÉPONSES';
    return `<div class="day-job-entry"><b>${esc(j.title)}</b><small>${esc(state)} · proposé par ${esc(memberName(j.created_by))}</small>${accepted.length?`<p>Accepté : ${accepted.map(esc).join(', ')}</p>`:''}${waiting.length?`<p class="pending-text">À confirmer : ${waiting.map(esc).join(', ')}</p>`:''}${declined.length?`<p class="declined-text">Indisponible : ${declined.map(esc).join(', ')}</p>`:''}${j.note?`<p>${noteHtml(j.note)}</p>`:''}</div>`;
  }).join(''):'<p class="muted">Aucun chantier prévu.</p>';
  document.querySelectorAll('[data-daystatus]').forEach(b=>{b.hidden=false;});
  $('dayActionMenu').hidden=false;
  $('mainMenu').hidden=true;
  $('menuToggle').setAttribute('aria-expanded','false');
}

async function setDayStatus(choice) {
  if(!me?.id)return toast('Connecte-toi pour modifier le calendrier partagé.');
  if(!selectedDay)return;
  const status=choice.startsWith('limited')?'limited':choice;
  const note=choice==='limitedS'?'S':choice==='limitedM'?'M':'';
  const optimistic={user_id:me.id,day:selectedDay,status,note};
  availability=availability.filter(a=>!(a.day===selectedDay&&a.user_id===me.id));
  availability.push(optimistic);
  drawCalendar();
  const {error}=await db.from('availability').upsert(optimistic,{onConflict:'user_id,day'});
  if(error){ await refresh(); return toast('Calendrier non enregistré : '+error.message); }
  $('dayActionMenu').hidden=true;
  toast('Ta disponibilité a été enregistrée');
  await refresh();
}

function openDayNote(day) {
  selectedDay=day;
  const note=dayNotes.find(n=>n.day===day);
  $('selectedDayLabel').textContent=new Date(day+'T12:00:00').toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long'});
  $('daynoteText').value=note?.comment||'';
  $('daynoteHistory').innerHTML=note?`<p class="muted">Dernière modification par ${esc(memberName(note.updated_by))} · ${new Date(note.updated_at).toLocaleString('fr-FR')}</p><p>${noteHtml(note.comment)}</p>`:'<p class="muted">Aucun commentaire pour cette journée.</p>';
  drawCalendar();
  showPanel('daynotePanel');
}

async function saveDayNote() {
  const comment=$('daynoteText').value.trim();
  if(!selectedDay)return;

  const {error}=await db.from('day_notes').upsert({
    day:selectedDay,
    comment,
    updated_by:me.id,
    updated_at:new Date().toISOString()
  },{onConflict:'day'});

  if(error) {
    toast('Commentaire non enregistré : '+error.message);
    return;
  }

  toast('Commentaire de la journée enregistré');
  showPanel('');
  await refresh();
}

function renderRequests() {
  const mine=participants.filter(p=>p.user_id===me.id&&p.status==='invited');
  $('requestlist').innerHTML=mine.length?'':'<p class="muted">Aucune invitation en attente 👍</p>';

  mine.forEach(p=>{
    const j=jobs.find(x=>x.id===p.job_id);
    if(!j)return;
    const proposer=memberName(j.created_by);
    const c=document.createElement('div');
    c.className='card invitation-card';
    c.innerHTML=`<div class="invitation-tag">🔔 INVITATION À CONFIRMER</div><h3>🐑 ${esc(j.title)}</h3><p>📅 ${esc(new Date(j.day+'T12:00:00').toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long',year:'numeric'}))}</p><p>Proposé par <b>${esc(proposer)}</b></p>${j.note?`<p>📝 ${noteHtml(j.note)}</p>`:''}<div class="card-actions"><button class="accept">✓ J'ACCEPTE</button><button class="reject">✕ INDISPONIBLE</button></div>`;
    c.querySelector('.accept').onclick=()=>answer(p.id,'accepted');
    c.querySelector('.reject').onclick=()=>answer(p.id,'declined');
    $('requestlist').append(c);
  });
}


function renderJobs() {
  const list = jobs
    .filter(j => j.status !== 'cancelled' && j.day >= dateISO(today()))
    .slice(0, 20);

  $('joblist').innerHTML = list.length
    ? ''
    : '<p class="muted">Pas encore de chantier programmé.</p>';

  list.forEach(j => {
    const ps = participants.filter(p => p.job_id === j.id);
    const names = ps
      .filter(p => p.status === 'accepted')
      .map(p => memberName(p.user_id));

    const c = document.createElement('div');
    c.className = 'card job-card';

    const isMandated = j.proposer_mode === 'mandated';
    const proposer = memberName(j.created_by);

    c.innerHTML = `
      <h3>🐑 ${esc(j.title)}</h3>
      <p>📅 ${esc(j.day)}</p>
      <p><b>${jobConfirmed(j.id)
        ? '🔵 CONFIRMÉ'
        : '🟡 EN ATTENTE DES RÉPONSES'}</b></p>
      <p>📋 ${isMandated ? 'Mandaté par' : 'Proposé par'}
        ${esc(proposer)}${isMandated ? ' · ne participe pas' : ''}</p>
      <p>✂️ ${names.map(esc).join(' · ') || 'En attente des réponses'}</p>
      ${j.note ? `<p>📝 ${noteHtml(j.note)}</p>` : ''}
      ${j.created_by === me.id ? `
        <div class="card-actions job-actions">
          <button type="button" class="edit-job">MODIFIER</button>
          <button type="button" class="delete-job">SUPPRIMER</button>
        </div>
      ` : ''}
    `;

    const edit = c.querySelector('.edit-job');
    if (edit) edit.onclick = () => editJob(j.id);

    const del = c.querySelector('.delete-job');
    if (del) del.onclick = () => deleteJob(j.id, j.title);

    $('joblist').append(c);
  });
}

async function editJob(id) {
  const job = jobs.find(j => j.id === id);

  if (!job || job.created_by !== me.id) {
    return toast('Seul le créateur peut modifier ce chantier.');
  }

  const title = prompt('Nom du chantier :', job.title);
  if (title === null) return;
  if (!title.trim()) return toast('Le nom est obligatoire.');

  const day = prompt('Date du chantier (AAAA-MM-JJ) :', job.day);
  if (day === null) return;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    return toast('Date invalide.');
  }

  const note = prompt('Commentaire / adresse :', job.note || '');
  if (note === null) return;

  const { error } = await db.from('jobs')
    .update({
      title: title.trim(),
      day,
      note
    })
    .eq('id', id)
    .eq('created_by', me.id);

  if (error) return toast('Modification impossible : ' + error.message);

  toast('Chantier modifié.');
  await refresh();
}

async function deleteJob(id, title) {
  const job = jobs.find(j => j.id === id);

  if (!job || job.created_by !== me.id) {
    return toast('Seul le créateur peut supprimer ce chantier.');
  }

  if (!confirm(
    `Supprimer définitivement le chantier « ${title} » et ses invitations ?`
  )) return;

  // On supprime d'abord les invitations liées à ce chantier.
  const { error: participantsError } = await db
    .from('job_participants')
    .delete()
    .eq('job_id', id);

  if (participantsError) {
    return toast('Suppression des invitations impossible : ' +
      participantsError.message);
  }

  const { error } = await db.from('jobs')
    .delete()
    .eq('id', id)
    .eq('created_by', me.id);

  if (error) {
    return toast('Suppression du chantier impossible : ' + error.message);
  }

  toast('Chantier supprimé définitivement.');
  await refresh();
}

function renderTeam() {
  const ordered=[...members].sort((a,b)=>(a.user_id===me.id?-1:0)-(b.user_id===me.id?-1:0));
  $('teamlist').innerHTML=ordered.map(m=>`<div class="card team-member-card"><div><h3>✂️ ${esc(m.display_name)} ${m.user_id===me.id?'· MOI':''}</h3><p>Membre de l’équipe · droits identiques</p></div></div>`).join('')||'<p class="muted">Aucun membre.</p>';
}


async function answer(id,status) {
  const {error}=await db.from('job_participants').update({
    status,
    responded_at:new Date().toISOString()
  }).eq('id',id).eq('user_id',me.id);

  if(error)toast(error.message);
  else {
    toast(status==='accepted'?'Présence confirmée !':'Invitation refusée');
    await refresh();
  }
}

$('loginBtn').onclick=async()=>{
  const name=$('memberName').value.trim();
  const pin=$('memberPin').value.trim();
  const msg=$('msg');
  if(name.length<2 || name.length>32) { msg.textContent='Entre ton prénom ou nom (2 à 32 caractères).'; return; }
  if(!/^\d{4}$/.test(pin)) { msg.textContent='Le code PIN doit contenir exactement 4 chiffres.'; return; }
  if(!db) { msg.textContent='Connexion à Supabase non initialisée. Recharge l’application.'; return; }
  const btn=$('loginBtn'); btn.disabled=true; msg.textContent='Connexion sécurisée…';
  try {
    const {data:access,error:accessError}=await db.functions.invoke('member-access',{body:{name,pin}});
    if(accessError) throw accessError;
    if(access?.error) throw new Error(access.error);
    if(!access?.token_hash) throw new Error('Le serveur n’a pas retourné de jeton de connexion.');
    const {data:verified,error:verifyError}=await db.auth.verifyOtp({token_hash:access.token_hash,type:'email'});
    if(verifyError) throw verifyError;
    if(!verified?.user) throw new Error('La session n’a pas pu être ouverte.');
    msg.textContent=access.is_new_member?'Compte créé, ouverture du planning…':'Connexion réussie, ouverture du planning…';
    await enter(verified.user);
  } catch(e) {
    msg.textContent=e.message||'Connexion impossible.';
  } finally { btn.disabled=false; }
};

$('logout').onclick=async()=>{
  await db.auth.signOut();
  me=null; myProfile=null;
  $('app').hidden=true; $('login').hidden=false; $('logout').hidden=true;
  $('memberPin').value='';
  $('loginTitle').textContent='Te revoilà !';
  $('loginIntro').textContent='Entre ton code PIN pour ouvrir le planning.';
  $('loginBtn').textContent='OUVRIR LE PLANNING →';
  $('msg').textContent='';
};
$('prev').onclick=()=>{monthOffset--;drawCalendar()};
$('next').onclick=()=>{monthOffset++;drawCalendar()};
$('range30').onclick=()=>{monthOffset=0;drawCalendar()};


document.querySelectorAll('[data-panel]').forEach(b=>{
  b.onclick=()=>{
    const id=b.dataset.panel;
    showPanel(id);
    $('mainMenu').hidden=true;
    $('menuToggle').setAttribute('aria-expanded','false');

    if(id==='calendar') {
      $('dayActionMenu').hidden=true;
      $('weeklabel').scrollIntoView({behavior:'smooth',block:'start'});
    }

    if(id==='availability') {
      $('adate').value=selectedDay||dateISO(today());
      $('astatus').value='available';
      $('limitPeriod').value='M';
      $('limitLabel').hidden=true;
    }

    if(id==='job') {
      $('jdate').value=selectedDay||dateISO(today());
      $('memberchecks').innerHTML=members.filter(m=>m.user_id!==me.id).map(m=>`<label class="member-option"><input type="checkbox" value="${esc(m.user_id)}"><span>${esc(m.display_name)}</span></label>`).join('')||'<p class="muted">Ajoute d’abord les autres membres.</p>';
      $('participantDropdown').hidden=true;
      $('participantToggle').setAttribute('aria-expanded','false');
      updateParticipantPicker();
    }
  };
});

document.querySelectorAll('[data-back]').forEach(b=>b.onclick=()=>showPanel(''));

$('astatus').onchange=()=>{$('limitLabel').hidden=$('astatus').value!=='limited';};
$('saveA').onclick=async()=>{
  if(!me?.id)return toast('Connecte-toi pour modifier le calendrier partagé.');
  const day=$('adate').value;
  if(!day)return toast('Choisis une date');
  const status=$('astatus').value;
  const note=status==='limited'?$('limitPeriod').value:'';
  const {error}=await db.from('availability').upsert({user_id:me.id,day,status,note},{onConflict:'user_id,day'});
  if(error)toast('Disponibilité non enregistrée : '+error.message);
  else {
    toast('Ta disponibilité a été enregistrée');
    showPanel('');
    await refresh();
  }
};

function updateParticipantPicker() {
  const checked=[...document.querySelectorAll('#memberchecks input:checked')];
  const count=checked.length;
  $('participantCount').textContent=count+' sélectionné'+(count>1?'s':'');
  $('participantSummary').textContent=count
    ? checked.map(input=>input.closest('label')?.querySelector('span')?.textContent||'').filter(Boolean).join(', ')
    : 'Sélectionner les participants';
}

$('participantToggle').onclick=()=>{
  const dropdown=$('participantDropdown');
  dropdown.hidden=!dropdown.hidden;
  $('participantToggle').setAttribute('aria-expanded',String(!dropdown.hidden));
};
$('memberchecks').addEventListener('change',event=>{
  if(event.target.matches('input[type="checkbox"]'))updateParticipantPicker();
});

$('createJob').onclick=async()=>{
  const title=$('jname').value.trim();
  const day=$('jdate').value;
  const button=$('createJob');
  // Les horaires ne sont pas utilisés par l'équipe : valeurs techniques
  // neutres requises par l'ancien schéma SQL (colonnes NOT NULL).
  const start='00:00';
  const end='23:59';

  if(!title||!day)return toast('Vérifie le nom et la date');
  if(!me?.id)return toast('Reconnecte-toi avant de proposer un chantier.');

  const proposerMode=document.querySelector('input[name="jobMode"]:checked')?.value==='mandated'?'mandated':'participate';
  const selected=[...new Set([...document.querySelectorAll('#memberchecks input:checked')].map(x=>x.value).filter(id=>id && id!==me.id))];
  if(proposerMode==='mandated' && selected.length===0) return toast('En mode mandaté, invite au moins un tondeur.');
  button.disabled=true;
  button.textContent='ENVOI EN COURS…';

  try {
    const {data:job,error}=await db.from('jobs').insert({
      created_by:me.id,
      title,
      day,
      start_time:start,
      end_time:end,
      note:$('jnote').value.trim(),
      proposer_mode:proposerMode,
      status:'scheduled'
    }).select().single();

    if(error)throw new Error('Création du chantier impossible : '+error.message);
    if(!job?.id)throw new Error('Supabase n’a pas retourné le chantier créé.');

    const rows=[
      ...(proposerMode==='participate'?[{job_id:job.id,user_id:me.id,status:'accepted'}]:[]),
      ...selected.map(user_id=>({job_id:job.id,user_id,status:'invited'}))
    ];
    const result=await db.from('job_participants').insert(rows);

    if(result.error) {
      // Ne pas laisser un chantier orphelin qui semblerait confirmé.
      await db.from('jobs').update({status:'cancelled'}).eq('id',job.id).eq('created_by',me.id);
      throw new Error('Le chantier a été créé mais les invitations n’ont pas été enregistrées : '+result.error.message+'. Vérifie les droits SQL des invitations.');
    }

    toast(proposerMode==='mandated'
      ? 'Chantier mandaté créé : '+selected.length+' invitation(s) envoyée(s).'
      : selected.length
        ? 'Chantier créé : '+selected.length+' invitation(s) envoyée(s).'
        : 'Chantier créé. Tu n’as sélectionné aucun autre tondeur.');
    $('jname').value='';
    $('jnote').value='';
    document.querySelector('input[name="jobMode"][value="participate"]').checked=true;
    showPanel('');
    await refresh();
  } catch(error) {
    toast(error.message||'Erreur lors de la création du chantier.');
  } finally {
    button.disabled=false;
    button.innerHTML='ENVOYER LES INVITATIONS <span>→</span>';
  }
};


$('pendingCard').onclick=()=>showPanel('requests');
$('pendingCard').onkeydown=event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();showPanel('requests');}};
$('menuToggle').onclick=(event)=>{
  event.stopPropagation();
  const opening=$('mainMenu').hidden;
  $('mainMenu').hidden=!opening;
  $('menuToggle').setAttribute('aria-expanded',String(opening));
};
document.addEventListener('click',event=>{
  if(!$('mainMenu').hidden && !event.target.closest('#mainMenu') && !event.target.closest('#menuToggle')) {
    $('mainMenu').hidden=true;
    $('menuToggle').setAttribute('aria-expanded','false');
  }
});
$('closeDayMenu').onclick=()=>{$('dayActionMenu').hidden=true;};
document.querySelectorAll('[data-daystatus]').forEach(b=>b.onclick=()=>setDayStatus(b.dataset.daystatus));
$('dayProposeJob').onclick=()=>{
  $('dayActionMenu').hidden=true;
  showPanel('job');
  $('jdate').value=selectedDay;
  $('memberchecks').innerHTML=members.filter(m=>m.user_id!==me.id).map(m=>`<label class="member-option"><input type="checkbox" value="${m.user_id}"><span>${esc(m.display_name)}</span></label>`).join('')||'<p class="muted">Ajoute d’abord les autres membres.</p>';
};
$('dayViewNotes').onclick=()=>{ $('dayActionMenu').hidden=true; openDayNote(selectedDay); };

$('saveDayNote').onclick=saveDayNote;

init();
// ===== V2.1 — GESTION DE L'ÉQUIPE =====

async function callMemberManage(payload) {
  const { data, error } = await db.functions.invoke('member-manage', {
    body: payload
  });

  if (error) throw new Error(error.message || 'Erreur Supabase');
  if (data?.error) throw new Error(data.error);
  if (!data?.ok) throw new Error('Opération non confirmée');

  return data;
}

// AJOUTER UN TONDEUR
async function addTeamMember() {
  const displayName = prompt('Nom du nouveau tondeur :');
  if (displayName === null) return;

  const name = displayName.trim();
  if (name.length < 2 || name.length > 32) {
    return toast('Nom invalide : 2 à 32 caractères.');
  }

  const pin = prompt('Code PIN personnel à 4 chiffres :');
  if (pin === null) return;

  if (!/^\d{4}$/.test(pin)) {
    return toast('Le PIN doit contenir 4 chiffres.');
  }

  try {
    await callMemberManage({
      action: 'create',
      display_name: name,
      pin
    });

    toast('Tondeur ajouté !');
    await refresh();
  } catch (e) {
    toast('Erreur : ' + e.message);
  }
}

// MODIFIER UN TONDEUR
async function editTeamMember(userId, currentName) {
  const displayName = prompt('Nouveau nom :', currentName);
  if (displayName === null) return;

  const name = displayName.trim();
  if (name.length < 2 || name.length > 32) {
    return toast('Nom invalide.');
  }

  const pin = prompt('Nouveau PIN à 4 chiffres (vide pour conserver l’ancien) :');
  if (pin === null) return;

  if (pin !== '' && !/^\d{4}$/.test(pin)) {
    return toast('PIN invalide.');
  }

  try {
    await callMemberManage({
      action: 'update',
      user_id: userId,
      display_name: name,
      pin
    });

    toast('Profil modifié !');
    await refresh();
  } catch (e) {
    toast('Erreur : ' + e.message);
  }
}

// SUPPRIMER DÉFINITIVEMENT UN TONDEUR
async function removeTeamMember(userId, name) {
  if (userId === me?.id) {
    return toast('Tu ne peux pas supprimer ton propre compte.');
  }

  const confirmation = confirm(
    'Supprimer définitivement ' + name + ' ?\n\n' +
    'Ses disponibilités, invitations et chantiers créés seront supprimés.\n' +
    'Cette action est irréversible.'
  );

  if (!confirmation) return;

  try {
    await callMemberManage({
      action: 'delete',
      user_id: userId
    });

    toast('Tondeur supprimé.');
    await refresh();
  } catch (e) {
    toast('Erreur : ' + e.message);
  }
}

// AFFICHAGE DE L'ÉQUIPE

function renderTeam() {
  const ordered = [...members].sort((a, b) =>
    (a.user_id === me.id ? -1 : 0) -
    (b.user_id === me.id ? -1 : 0)
  );

  $('teamlist').innerHTML = `
    <button type="button" class="team-add-button" id="addTeamMemberBtn">
      <span class="team-button-icon">＋</span>
      <span>
        <strong>AJOUTER UN TONDEUR</strong>
        <small>Créer un nouveau profil</small>
      </span>
    </button>

    <div class="team-list">
      ${ordered.map(m => `
        <article class="card team-member-card">
          <div class="team-member-heading">
            <div class="team-avatar">✂</div>
            <div class="team-member-info">
              <h3>${esc(m.display_name)}</h3>
              <p>${m.user_id === me.id ? 'Ton compte · MOI' : 'Membre de l’équipe'}</p>
            </div>
            ${m.user_id === me.id
              ? '<span class="team-you">MOI</span>'
              : ''}
          </div>

          <div class="team-member-actions">
            <button type="button"
              class="team-edit-button"
              data-edit-member="${esc(m.user_id)}">
              ✎ MODIFIER
            </button>

            ${m.user_id !== me.id ? `
              <button type="button"
                class="team-delete-button"
                data-delete-member="${esc(m.user_id)}">
                ✕ SUPPRIMER
              </button>
            ` : ''}
          </div>
        </article>
      `).join('')}
    </div>
  `;

  $('addTeamMemberBtn').onclick = addTeamMember;

  document.querySelectorAll('[data-edit-member]').forEach(button => {
    button.onclick = () => {
      const member = members.find(
        m => m.user_id === button.dataset.editMember
      );
      if (member) editTeamMember(member.user_id, member.display_name);
    };
  });

  document.querySelectorAll('[data-delete-member]').forEach(button => {
    button.onclick = () => {
      const member = members.find(
        m => m.user_id === button.dataset.deleteMember
      );
      if (member) removeTeamMember(member.user_id, member.display_name);
    };
  });
}

