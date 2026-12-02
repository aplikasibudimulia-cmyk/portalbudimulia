import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const ADMIN_EMAIL_WHITELIST = ['aplikasibudimulia@gmail.com']

async function verifyStaffRequest(req: Request): Promise<boolean> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || Deno.env.get('SRK')
  if (!supabaseUrl || !serviceKey) return false

  const sb = createClient(supabaseUrl, serviceKey)

  // 1. Cek ebm_token di x-client-info terhadap tabel app_sessions
  const clientInfo = req.headers.get('x-client-info') || ''
  const tokenMatch = clientInfo.match(/ebm_token:([^;\s]+)/)
  if (tokenMatch?.[1]) {
    const { data: sess } = await sb
      .from('app_sessions')
      .select('role, expires_at')
      .eq('session_token', tokenMatch[1])
      .gt('expires_at', new Date().toISOString())
      .maybeSingle()
    const role = String(sess?.role || '').toLowerCase()
    if (['guru', 'admin', 'staff', 'staf', 'piket'].includes(role)) return true
    if (['murid', 'siswa', 'orang_tua'].includes(role)) return false
  }

  // 2. Cek Supabase Auth JWT di Authorization header
  const authHeader = req.headers.get('authorization') || ''
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const jwt = authHeader.slice(7).trim()
    if (jwt && jwt.split('.').length === 3) {
      const { data: userRes } = await sb.auth.getUser(jwt)
      const user = userRes?.user
      if (user) {
        if (ADMIN_EMAIL_WHITELIST.includes(String(user.email || '').toLowerCase())) return true
        if ((user.app_metadata as Record<string, unknown>)?.role === 'admin') return true
        const { data: akun } = await sb
          .from('akun_pengguna')
          .select('role, status')
          .eq('id', user.id)
          .eq('status', 'aktif')
          .maybeSingle()
        const role = String(akun?.role || '').toLowerCase()
        if (['guru', 'admin', 'staff', 'staf', 'piket'].includes(role)) return true
      }
    }
  }

  return false
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    // WAJIB verifikasi sesi Guru / Admin resmi sebelum menghapus file di Cloudinary!
    const isStaff = await verifyStaffRequest(req)
    if (!isStaff) {
      return new Response(JSON.stringify({ error: 'Akses ditolak: Hanya Guru / Admin resmi yang dapat menghapus file.' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 403,
      })
    }

    const { public_id, resource_type = 'image' } = await req.json()

    if (!public_id) {
      return new Response(JSON.stringify({ error: 'public_id is required' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 400,
      })
    }

    const CLOUDINARY_API_KEY = Deno.env.get('CLOUDINARY_API_KEY')
    const CLOUDINARY_API_SECRET = Deno.env.get('CLOUDINARY_API_SECRET')
    const CLOUDINARY_CLOUD_NAME = Deno.env.get('CLOUDINARY_CLOUD_NAME')

    if (!CLOUDINARY_API_KEY || !CLOUDINARY_API_SECRET || !CLOUDINARY_CLOUD_NAME) {
       return new Response(JSON.stringify({ error: 'Cloudinary credentials missing in environment variables' }), {
         headers: { ...corsHeaders, 'Content-Type': 'application/json' },
         status: 500,
       })
    }

    const timestamp = Math.floor(Date.now() / 1000)
    
    // Generate signature: SHA-1 of public_id=<id>&timestamp=<ts><api_secret>
    const strToSign = `public_id=${public_id}&timestamp=${timestamp}${CLOUDINARY_API_SECRET}`
    
    // Hash using Web Crypto API
    const encoder = new TextEncoder()
    const data = encoder.encode(strToSign)
    const hashBuffer = await crypto.subtle.digest('SHA-1', data)
    const hashArray = Array.from(new Uint8Array(hashBuffer))
    const signature = hashArray.map(b => b.toString(16).padStart(2, '0')).join('')

    const formData = new FormData()
    formData.append('public_id', public_id)
    formData.append('api_key', CLOUDINARY_API_KEY)
    formData.append('timestamp', timestamp.toString())
    formData.append('signature', signature)

    const url = `https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/${resource_type}/destroy`
    
    const response = await fetch(url, {
      method: 'POST',
      body: formData
    })

    const result = await response.json()

    return new Response(JSON.stringify(result), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: response.ok ? 200 : 400,
    })
  } catch (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 500,
    })
  }
})
