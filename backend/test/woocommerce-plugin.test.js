import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Static checks of the WordPress plugin. PHP is not available in this environment, so these do NOT
 * execute the plugin — they catch wiring mistakes (missing files/methods, unguarded routes, protocol
 * drift from the Node side). Runtime behaviour must still be verified on a staging WordPress site.
 */
const ROOT = path.resolve(import.meta.dirname, '../../woocommerce-plugin/dealmate-for-woocommerce');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const phpFiles = ['dealmate-for-woocommerce.php', 'uninstall.php', ...fs.readdirSync(path.join(ROOT, 'includes')).map((f) => `includes/${f}`)];

/** Strips strings and comments so structural checks aren't fooled by their contents. */
function code(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, '""');
}

describe('WooCommerce plugin (static checks — PHP not executed)', () => {
  it.each(phpFiles)('%s starts with <?php, is guarded against direct access, and has balanced brackets', (f) => {
    const src = read(f);
    expect(src.startsWith('<?php')).toBe(true);
    expect(src).toMatch(f === 'uninstall.php' ? /defined\( 'WP_UNINSTALL_PLUGIN' \) \|\| exit;/ : /defined\( 'ABSPATH' \) \|\| exit;/);
    const c = code(src);
    for (const [o, cl] of [['{', '}'], ['(', ')'], ['[', ']']]) {
      expect(c.split(o).length, `${f} ${o}${cl}`).toBe(c.split(cl).length);
    }
  });

  it('every required include exists', () => {
    const main = read('dealmate-for-woocommerce.php');
    for (const m of main.matchAll(/require_once DEALMATE_DIR \. '([^']+)'/g)) {
      expect(fs.existsSync(path.join(ROOT, m[1])), m[1]).toBe(true);
    }
  });

  it('every hooked or routed method exists in its class', () => {
    for (const f of phpFiles.filter((x) => x.startsWith('includes/'))) {
      const src = read(f);
      const refs = [...src.matchAll(/array\( __CLASS__, '([a-z_]+)' \)/g)].map((m) => m[1]);
      const routed = [...src.matchAll(/\$r\( '[^']+', '[A-Z]+', '([a-z_]+)' \)/g)].map((m) => m[1]);
      for (const name of [...refs, ...routed]) expect(src, `${f}: ${name}`).toMatch(new RegExp(`function ${name}\\(`));
    }
  });

  it('every REST route requires the DealMate signature', () => {
    const rest = read('includes/class-dealmate-rest.php');
    expect(rest).toMatch(/'permission_callback' => \$auth/);
    expect(rest).toMatch(/\$auth = array\( 'DealMate_Signing', 'verify' \)/);
    expect(rest).not.toMatch(/__return_true/);
  });

  it('signing format matches the Node implementation (METHOD, path, timestamp, nonce, sha256(body))', () => {
    const php = read('includes/class-dealmate-signing.php');
    expect(php).toContain("implode( \"\\n\", array( strtoupper( $method ), $path, $timestamp, $nonce, hash( 'sha256', $body ) ) )");
    expect(php).toContain("hash_hmac( 'sha256',");
    expect(php).toContain('hash_equals(');
    expect(php).toMatch(/const MAX_SKEW = 300;/);
    const js = fs.readFileSync(path.resolve(import.meta.dirname, '../src/modules/integrations/woocommerce/signing.js'), 'utf8');
    expect(js).toContain("[method.toUpperCase(), path, String(timestamp), nonce, sha256(body ?? '')].join('\\n')");
    expect(js).toContain('MAX_SKEW_SECONDS = 300');
  });

  it('outbound webhooks put the event id inside the signed body', () => {
    const wh = read('includes/class-dealmate-webhooks.php');
    expect(wh).toMatch(/'event_id' => \$event_id/);
  });

  it('admin actions check capabilities and nonces', () => {
    const admin = read('includes/class-dealmate-admin.php');
    for (const fn of ['connect', 'disconnect', 'save_review_setting']) {
      const body = admin.split(`function ${fn}(`)[1].split('public static function')[0];
      expect(body, fn).toMatch(/current_user_can\( 'manage_woocommerce' \)/);
      expect(body, fn).toMatch(/check_admin_referer\(/);
    }
    expect(admin).toMatch(/wp_verify_nonce\(/); // order meta box
  });

  it('only simple and variable products are accepted (bundle/composite/subscription types refused)', () => {
    expect(read('includes/class-dealmate-rest.php')).toContain("array( 'simple', 'variable' )");
  });
});
