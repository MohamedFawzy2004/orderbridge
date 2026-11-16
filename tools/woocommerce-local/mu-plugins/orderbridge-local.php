<?php
/**
 * Plugin Name: OrderBridge local check settings
 * Description: INT-WOO-V01 only (tools/woocommerce-local). Never install this on a real store.
 *
 * Each change is the smallest one that lets a store inside Docker deliver to the API on this machine.
 * They are listed as test-environment differences in the INT-WOO-V01 evidence.
 */

// Deliver webhooks during the request that caused them. Real stores queue them in Action Scheduler
// and run them from WP-Cron; this container cannot loop back to itself, so WP-Cron is disabled.
add_filter('woocommerce_webhook_deliver_async', '__return_false');

// Docker's host.docker.internal is a private address, which wp_safe_remote_request() refuses by
// default (correctly, on a real store). Allow exactly that host, nothing else.
add_filter(
    'http_request_host_is_external',
    static function ($external, $host) {
        return $host === 'host.docker.internal' ? true : $external;
    },
    10,
    2
);

// wp_safe_remote_request() also allows only ports 80, 443 and 8080. The local API listens on 3100
// (E2E) or 3000 (dev); allow those for that host only.
add_filter(
    'http_allowed_safe_ports',
    static function ($ports, $host) {
        return $host === 'host.docker.internal' ? array_merge($ports, [3000, 3100]) : $ports;
    },
    10,
    2
);
