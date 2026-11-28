import type { EventClassification } from '@mailforge/shared';

export interface TrackingSignal {
  eventType: 'open' | 'click' | 'honeypot_click';
  method: string;
  userAgent: string;
  ipAddress: string;
  headers: Record<string, string | string[] | undefined>;
  deliveredAt?: Date | null;
  eventAt: Date;
  honeypotAlreadyTriggered?: boolean;
  recentBurstClicksInWindow?: number;
}

export interface ClassificationResult {
  classification: EventClassification;
  isBot: boolean;
  reason: string | null;
}

const SECURITY_SCANNER_UA_PATTERNS = [
  /microsoft-defender-safelinks/i,
  /safelinks/i,
  /mimecast/i,
  /proofpoint/i,
  /barracuda/i,
  /symantec/i,
  /messagelabs/i,
  /forcepoint/i,
  /sophos/i,
  /headlesschrome/i,
  /phantomjs/i,
  /curl\//i,
  /python-requests/i,
  /go-http-client/i,
  /bot|crawler|spider|scanner|preview/i,
];

const APPLE_MPP_UA_PATTERN = /mozilla\/5\.0$/i;
const GOOGLE_IMAGE_PROXY_PATTERN = /googleimageproxy/i;

function isAppleProxyIp(ip: string): boolean {
  // Apple owns 17.0.0.0/8 (AS714) used extensively by Apple Mail Privacy Protection proxies
  return ip.startsWith('17.');
}

/**
 * Four-Stage Bot & Privacy-Proxy Classification Pipeline:
 *  Stage 1: Honeypot trap link (deterministic scanner catch)
 *  Stage 2: Sub-5-second timing window & multi-link burst correlation
 *  Stage 3: HTTP method, security-gateway headers, User-Agent, and Apple MPP IP/proxy signatures
 *  Stage 4: Verified human fallback
 */
export function classifyTrackingEvent(signal: TrackingSignal): ClassificationResult {
  const ua = signal.userAgent?.trim() ?? '';

  // Stage 1: Honeypot trap link hit (or recipient already tripped the honeypot)
  if (signal.eventType === 'honeypot_click' || signal.honeypotAlreadyTriggered) {
    return {
      classification: 'security_scanner',
      isBot: true,
      reason: 'honeypot_trap_triggered',
    };
  }

  // Stage 2a: Non-GET preflight scanners (HEAD/OPTIONS)
  if (signal.method.toUpperCase() === 'HEAD') {
    return {
      classification: 'security_scanner',
      isBot: true,
      reason: 'http_head_preflight_scanner',
    };
  }

  // Stage 2b: Sub-5-second post-delivery prefetch window
  if (signal.deliveredAt) {
    const deltaMs = signal.eventAt.getTime() - signal.deliveredAt.getTime();
    if (deltaMs >= 0 && deltaMs < 5_000) {
      return {
        classification: 'security_scanner',
        isBot: true,
        reason: `sub_5s_delivery_burst_${deltaMs}ms`,
      };
    }
  }

  // Stage 2c: Unnatural multi-link burst (3+ distinct links clicked inside 2 seconds)
  if (signal.eventType === 'click' && (signal.recentBurstClicksInWindow ?? 0) >= 3) {
    return {
      classification: 'security_scanner',
      isBot: true,
      reason: 'multi_link_burst_crawl',
    };
  }

  // Stage 3a: Known security gateway headers or User-Agents
  const headerKeys = Object.keys(signal.headers).map((k) => k.toLowerCase());
  if (headerKeys.some((k) => k.includes('safelinks') || k.includes('mimecast'))) {
    return {
      classification: 'security_scanner',
      isBot: true,
      reason: 'security_gateway_header',
    };
  }

  for (const pattern of SECURITY_SCANNER_UA_PATTERNS) {
    if (pattern.test(ua)) {
      return {
        classification: 'security_scanner',
        isBot: true,
        reason: `scanner_ua_match:${pattern.source}`,
      };
    }
  }

  // Stage 3b: Apple Mail Privacy Protection (MPP) & Gmail Image Proxy on Open Pixels
  if (signal.eventType === 'open') {
    if (isAppleProxyIp(signal.ipAddress) || APPLE_MPP_UA_PATTERN.test(ua)) {
      return {
        classification: 'mpp_proxy',
        isBot: true,
        reason: 'apple_mpp_image_prefetch',
      };
    }
    if (GOOGLE_IMAGE_PROXY_PATTERN.test(ua)) {
      return {
        classification: 'mpp_proxy',
        isBot: true,
        reason: 'gmail_image_proxy_cache',
      };
    }
  }

  // Stage 4: Passed all bot & proxy gates
  return {
    classification: 'human',
    isBot: false,
    reason: null,
  };
}
