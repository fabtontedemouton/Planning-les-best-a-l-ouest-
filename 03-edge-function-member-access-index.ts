import { createClient } from 'npm:@supabase/supabase-js@2.49.1'
import bcrypt from 'npm:bcryptjs@2.4.3'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, 'Content-Type': 'application/json' },
})

function normalizeName(value: unknown): string {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .trim().toLowerCase().replace(/\s+/g, ' ')
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Méthode non autorisée.' }, 405)

  try {
    const { name, pin } = await req.json()
    const displayName = String(name ?? '').trim().replace(/\s+/g, ' ')
    const username = normalizeName(displayName)
    const pinText = String(pin ?? '')
    if (displayName.length < 2 || displayName.length > 32) return json({ error: 'Entre un prénom ou nom de 2 à 32 caractères.' }, 400)
    if (!/^\d{4}$/.test(pinText)) return json({ error: 'Le PIN doit contenir exactement 4 chiffres.' }, 400)

    const url = Deno.env.get('SUPABASE_URL')!
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
    const forwarded = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown'
    const rateKey = `${username}:${forwarded}`
    const { data: allowed, error: rateError } = await admin.rpc('consume_member_login_attempt', { p_key: rateKey })
    if (rateError) throw rateError
    if (!allowed) return json({ error: 'Trop de tentatives. Réessaie dans 15 minutes.' }, 429)

    const email = `${Array.from(new TextEncoder().encode(username)).map(x => x.toString(16).padStart(2, '0')).join('')}@members.bestalouest.invalid`
    const { data: credential, error: credentialError } = await admin
      .from('member_credentials').select('user_id,pin_hash').eq('username', username).maybeSingle()
    if (credentialError) throw credentialError

    let userId: string
    if (credential) {
      const valid = await bcrypt.compare(pinText, credential.pin_hash)
      if (!valid) return json({ error: 'Nom ou code PIN incorrect.' }, 401)
      userId = credential.user_id
    } else {
      const pinHash = await bcrypt.hash(pinText, 12)
      const randomPassword = `${crypto.randomUUID()}-${crypto.randomUUID()}-Aa9!`
      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email, password: randomPassword, email_confirm: true, user_metadata: { display_name: displayName },
      })
      if (createError) throw createError
      userId = created.user.id
      const { error: profileError } = await admin.from('team_members').insert({ user_id: userId, display_name: displayName })
      if (profileError) throw profileError
      const { error: saveError } = await admin.from('member_credentials').insert({ user_id: userId, username, pin_hash: pinHash })
      if (saveError) throw saveError
    }

    await admin.rpc('clear_member_login_attempts', { p_key: rateKey })
    const { data: link, error: linkError } = await admin.auth.admin.generateLink({ type: 'magiclink', email })
    if (linkError) throw linkError
    const tokenHash = link.properties?.hashed_token
    if (!tokenHash) throw new Error('Supabase n’a pas généré le jeton de connexion.')
    return json({ token_hash: tokenHash, is_new_member: !credential })
  } catch (error) {
    console.error('member-access:', error)
    return json({ error: error instanceof Error ? error.message : 'Erreur de connexion.' }, 400)
  }
})
