/*
  케어리스트 게시판 설정 파일
  ------------------------------------------------------------
  mode: 'supabase' — Supabase(무료 플랜, 서울 리전)의 posts / site_settings 테이블을
  읽고 씁니다. supabaseAnonKey 는 공개되어도 되는 publishable(anon) 키입니다.
  (service_role / secret 키는 절대 이 파일이나 저장소에 넣지 마세요.)

  프로젝트: carelist-board (org: carelist, Free plan)
  리전: Northeast Asia (Seoul) ap-northeast-2
  스키마: /workspace/work/supabase-schema.sql
*/
window.CARELIST_BOARD_CONFIG = {
  mode: 'supabase',
  supabaseUrl: 'https://rwccgltghnzdtrznwacv.supabase.co',
  supabaseAnonKey: 'sb_publishable_m2NxWWIU2lmsyOBV3OAmMw_8Kp_mmtV',
  storageBucket: 'post-images'
};
