// Verification specification test matrix for Firestore rules (Dirty Dozen payloads)
export const DIRTY_DOZEN_CHECKS = [
  'deny_unauthenticated_read_users',
  'deny_cross_user_private_pii_read',
  'deny_unverified_email_write',
  'deny_shadow_field_injection_on_user_public',
  'deny_oversized_user_id_gt_128',
  'deny_uid_spoof_in_robot_config',
  'deny_mutating_immutable_createdAt',
  'deny_updating_closed_trade_operation',
  'deny_array_gt_16_intelligences',
  'deny_invalid_stake_bounds',
  'deny_blanket_list_without_uid_match',
  'deny_spoofed_client_timestamp',
] as const;
