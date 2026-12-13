# 客户端服务索引

由 tools/flash-audit/catalog.cjs 生成。常量及封装来自 P-code，字段为 FFDec 重建的各调用点静态候选并集，分支可能互斥。没有服务器响应样本。
请求列省略公共字段。回调列仅列参数直接读取路径的前两层，动态键保留方括号。横线表示未识别，不能据此认定为空。调用次数按主客户端静态位置统计。
完整路径、调用者和回调见本地产物 services.json。协议与人工核对结果见[分析记录](README.md)。

| 常量 | 服务 | SendAndSelect 封装 | 调用点 | 业务请求键 | 回调读取候选 |
| --- | --- | --- | ---: | --- | --- |
| ACTION_1001 | user.get | select_userInfo | 11 | globalData, listData, uid | data, data.blue_vip_everyday_gifts, data.blue_vip_first_gifts, data.bonus_fids, data.everyday_gift_list, data.isFan, data.mix_gem, data.properties, data.slaves, data.vip_everyday_gifts, data.vip_first_gifts, params.globalData, params.listData, params.uid, task |
| ACTION_1002 | user.get_friends | select_friendInfo | 2 | force_update | data, data.friends, data.fsnum |
| ACTION_1003 | sys.get_config | select_sys | 1 | — | data.barrier, data.broadcast_templates, data.building, data.bullet, data.camp_system_simple, data.exchange_properties, data.feed_gift, data.free_gift, data.is_super, data.level_up_gift, data.msg_templates, data.pass_map_gift, data.ploy, data.properties, data.request_gift, data.return_msg_config, data.skill, data.skill_package, data.slaves, data.system_simple, data.umaps, data.user_costcoin, data.user_guide, data.user_online_gift, data.user_reward, data.user_task, data.version_ctrl, data.wolf_hard_ness, data.wolfs |
| ACTION_1004 | user.get_slaves | select_mySlaves | 1 | — | data.slaves |
| ACTION_1005 | user.catch_slave | send_catchSlave | 2 | slave_id, slave_type | [SendAndSelect.SERVER_NOW], data, data.[InterfaceJS.QQ_POINT_URL], data.slaves |
| ACTION_1006 | user.get_msgs | select_systemMsg | 1 | — | data, data.broadcasts, data.have_new, data.msgs |
| ACTION_1007 | store.buy_properties | send_shopBuyGoods | 2 | p_coin, p_gold, p_id, p_invite_score, p_num, p_pType, p_type, pay_type | data.[InterfaceJS.QQ_POINT_URL], params.p_coin, params.pay_type |
| ACTION_1008 | user.release_slave | send_sellSlave | 1 | slave_id, time_key | data.slaves |
| ACTION_1009 | user.get_umap | select_userLevelMap | 9 | mid, uid | data, params.uid, task |
| ACTION_1010 | umap.pk_wolfs | send_results | 2 | failed_num, failed_wolfs, hash_key, sign, spend | data.buildings, data.dmap, data.umap, params.sign |
| ACTION_1011 | umap.create_building | send_setBuild | 3 | bid, btype, place, slave_ids | data.done_time |
| ACTION_1012 | umap.upgrade_building | send_upgradeBuild | 1 | place, rise_lev, slave_ids | data.done_time, params.rise_lev |
| ACTION_1013 | umap.sell_building | send_sellBuild | 3 | place | — |
| ACTION_1014 | umap.embed_gem | send_embedBuild | 1 | gem_id, place | params.gem_id |
| ACTION_1015 | user.expand_slave_max | send_expand_slave_max | 1 | — | data |
| ACTION_1016 | user.mixtrue_gem | send_mixtrue_gem | 1 | gem_id | — |
| ACTION_1017 | user.comfort_slave | send_comfort_slave | 2 | slave_id | data.[InterfaceJS.QQ_POINT_URL] |
| ACTION_1018 | umap.lure_wolf | send_steal_wolf | 1 | friend_id | data |
| ACTION_1019 | user.do_task | send_do_task | 1 | name, node | — |
| ACTION_1020 | umap.use_card | send_use_card | 3 | card_id, card_name | data, params.card_id |
| ACTION_1021 | user.everyday_gift | send_everyday | 2 | — | data |
| ACTION_1022 | user.set_all_msgs_read | send_set_all_msgs_read | 1 | — | — |
| ACTION_1023 | user.feed_gift | send_feed_gift | 1 | data, id | [BaseModule.DATA] |
| ACTION_1024 | umap.move_building | send_move_tower | 1 | fplace, tplace | params.fplace, params.tplace |
| ACTION_1025 | umap.upshift_building | send_speedup_tower | 1 | card_id, place | data.user_slaves, params.card_id |
| ACTION_1026 | user.use_giftbag | send_use_giftbag | 1 | bag_id, bag_name | data, params.[GlobalString.DATA_KEY_BAG_ID], params.bag_name |
| ACTION_1027 | user.visit_friend | send_hit_spy | 1 | fid | data, params.fid |
| ACTION_1028 | umap.add_bomb_on_wall | send_add_trap_on_wall | 1 | bomb_id, place | params.bomb_id |
| ACTION_1029 | umap.remove_bomb_on_wall | send_remove_trap_on_wall | 1 | place | — |
| ACTION_1030 | user.commit_task | send_task | 1 | task_id | — |
| ACTION_1031 | user.get_balance | send_get_balance | 2 | — | data.coin |
| ACTION_1032 | store.score_exchange_property | send_shopBuyGoods_byScore | 0 | — | — |
| ACTION_1033 | user.get_qq_vip_gifts | send_getQQVIPGifs | 2 | action, pid | data, params.pid |
| ACTION_1034 | user.qq_yellow_diamond_free_gift | send_qq_yellow_diamond_free_gift | 2 | vip_type | data |
| ACTION_1035 | umap.use_drws | send_use_drws | 1 | card_id, card_name, mid | — |
| ACTION_1036 | store.buy_more_properties | send_buy_more_properties | 1 | p_dict, p_price | data.[InterfaceJS.QQ_POINT_URL] |
| ACTION_1037 | user.get_task | send_get_task | 1 | — | — |
| ACTION_1038 | user.do_guide | send_do_guide | 2 | code, gid | params.code, params.gid |
| ACTION_1039 | user.get_costcoin | send_get_costcoin | 2 | — | data |
| ACTION_1040 | user.get_costcoin_gift | send_get_costcoin_gift | 1 | coin_num, ctype, gift | params.gift |
| ACTION_1041 | user.online_gift | send_get_online_gift | 2 | — | data |
| ACTION_1042 | user.active_code_gift | send_active_code_gift | 1 | active_code | data.activecode_gift |
| ACTION_1043 | user.get_ploy_everytime_gifts | send_get_ploy_everytime_gifts | 1 | mcName | data.[0], data.[1], params.mcName |
| ACTTON_1044 | user.get_year_ploy | send_get_year_ploy | 2 | — | data |
| ACTTON_1045 | user.get_year_active_gifts | send_get_year_active_gifts | 1 | gift_type | data |
| ACTTON_1046 | user.active_log | send_get_active | 1 | activetype, fids | — |
| ACTTON_1047 | user.free_gift | send_free_gift | 2 | — | data.gift_records_list, data.receive_gift_nums, data.send_gift_nums, data.send_gift_person |
| ACTTON_1048 | user.send_gift | send_send_gift | 2 | friend_ids, gift_id | data |
| ACTTON_1049 | user.drop_gift | send_drop_gift | 1 | id | — |
| ACTTON_1052 | user.receive_gift | send_receive_gift | 1 | id, itemId, type | — |
| ACTTON_1100 | user.exchange_properties | send_exchange_properties | 1 | manner, material_properties, t_type, target_properties | — |
| ACTTON_1101 | user.exchanged_times | send_exchange_times | 1 | — | data |
| ACTION_1102 | user.drop_properties | send_drop_properties | 1 | id, type | — |
| ACTION_1050 | user.get_system_broadcast | send_get_system_broadcast | 1 | — | data |
| ACTION_1051 | user.get_global_broadcast | send_get_global_broadcast | 1 | — | data, data.my_list, data.others_list |
| ACTION_2009 | user.get_dmap | send_get_dmap | 1 | card_id, default_properties, mid, uid | data, data.properties |
| ACTION_2010 | dmap.pk_wolfs | send_dmap_results | 1 | exp_tower, failed_num, failed_wolfs, hash_key, sign, spend | data.buildings, data.dmap, data.umap, params.sign |
| ACTION_2011 | dmap.create_building | send_dmap_setBuild | 3 | bid, btype, place, slave_ids | data.done_time |
| ACTION_2012 | dmap.upgrade_building | send_dmap_upgradeBuild | 1 | place, rise_lev, slave_ids | data.done_time, params.rise_lev |
| ACTION_2013 | dmap.remove_building | send_dmap_sellBuild | 3 | place | — |
| ACTION_2014 | dmap.embed_gem | send_dmap_embedBuild | 1 | gem_id, place | params.gem_id |
| ACTION_2016 | dmap.mixtrue_gem | send_dmap_mixtrue_gem | 1 | gem_id | — |
| ACTION_2024 | dmap.move_building | send_dmap_move_tower | 1 | fplace, tplace | params.fplace, params.tplace |
| ACTION_2026 | dmap.open_dmap_baox | send_dmap_use_giftbag | 1 | bag_id, bag_name | data, params.[GlobalString.DATA_KEY_BAG_ID], params.bag_name |
| ACTION_2028 | dmap.add_bomb_on_wall | send_dmap_add_trap_on_wall | 1 | bomb_id, place | params.bomb_id |
| ACTION_2029 | dmap.remove_bomb_on_wall | send_dmap_remove_trap_on_wall | 1 | place | — |
| ACTION_2030 | sys.get_dmap_cfg | send_get_dmap_cfg | 1 | — | data.dm_building, data.dm_gift, data.dm_opt_cfg, data.dm_wolf_hard_ness, data.dmaps |
| ACTION_2031 | dmap.set_dmap_status | send_dream_exitOrOut | 2 | mapId, status | data, params.mapId, params.status |
| ACTION_2032 | dmap.get_dmap_top | send_get_dmap_top | 1 | isOld, keyMid, mid | data, data.tops |
| ACTION_2033 | dmap.get_dmap_log | send_get_dmap_log | 1 | mid | data, data.dmap |
| ACTION_2040 | dmap.get_rewards | send_get_rewards | 0 | — | — |
| ACTION_2041 | dmap.format_dmap_gifts | send_format_dmap_gifts | 0 | — | — |
| ACTION_3001 | user.use_wc | send_camp_use_wc | 2 | wc_id | data, params.wc_id |
| ACTION_3002 | user.get_camp | send_get_camp | 7 | uid | data, task |
| ACTION_3003 | camp.expand_wolf_max | send_camp_expand_wolf_max | 3 | max_type | data, params.max_type |
| ACTION_3004 | camp.defend_wolf | send_camp_defend_wolf | 2 | defend_num, wid | data |
| ACTION_3005 | camp.add_wolf_skill | send_camp_add_wolf_skill | 1 | sbid, sname, wid | data, params.sbid, params.sname, params.wid |
| ACTION_3006 | camp.del_wolf_skill | send_camp_del_wolf_skill | 1 | skid, wid | data, params.wid |
| ACTION_3007 | camp.del_wolf | send_camp_del_wolf | 1 | wid | data |
| ACTION_3008 | camp.use_exp_wolf | send_camp_use_exp_wolf | 1 | expid, wName, wValue, wid | data, params.expid, params.wName, params.wValue, params.wid |
| ACTION_3009 | camp.wolf_skill_lvup | send_camp_wolf_skill_lvup | 1 | sk_type, skid, wid | data, params.sk_type, params.wid |
| ACTION_3010 | camp.create_building | send_camp_create_building | 3 | bid, btype, place, slave_ids | data.done_time |
| ACTION_3011 | camp.upgrade_building | send_camp_upgrade_building | 1 | place, rise_lev, slave_ids | data.done_time, params.rise_lev |
| ACTION_3012 | camp.sell_building | send_camp_sell_building | 4 | p_id, p_type, place | params.p_id, params.p_type, params.place |
| ACTION_3013 | camp.move_building | send_camp_move_building | 1 | fplace, tplace | params.fplace, params.tplace |
| ACTION_3014 | camp.pk_start | send_camp_pk_start | 1 | action, buildings_worth, ffid, fid, wids, wolfs_worth | data, params.action, params.ffid, params.fid |
| ACTION_3015 | camp.pk_done | send_camp_pk_done | 1 | action, fid, sign, spend | data.buildings, data.dmap, data.umap, params.sign |
| ACTION_3016 | camp.retreat | send_camp_retreat | 2 | fid | data |
| ACTION_3017 | camp.embed_gem | send_camp_embed_gem | 1 | gem_id, place | params.gem_id |
| ACTION_3018 | camp.defend_start | send_camp_defend_start | 1 | buildings_worth, fid, wolfs_worth | data |
| ACTION_3019 | camp.defend_done | send_camp_defend_done | 1 | exp_tower, fid, sign, spend | data.buildings, data.dmap, data.umap, params.sign |
| ACTION_3020 | camp.create_mine | send_camp_create_mine | 1 | rate, slave_ids | data.mine, data.slaves |
| ACTION_3021 | camp.drop_mine | send_camp_drop_mine | 1 | — | data.mine, data.slaves |
| ACTION_3022 | camp.harvest_mine | send_camp_harvest_mine | 1 | isSteal, stealNum | data.harvest_properties, data.mine, data.slaves, params.isSteal, params.stealNum |
| ACTION_3023 | camp.steal_mine | send_camp_steal_mine | 1 | fid | data.steal_properties |
| ACTION_3024 | camp.get_arena | send_camp_get_arena | 1 | — | data |
| ACTION_3025 | camp.defend_arena_start | send_camp_defend_arena_start | 1 | buildings_worth, fid, wolfs_worth | data |
| ACTION_3026 | camp.defend_arena_done | send_camp_defend_arena_done | 1 | exp_tower, fid, sign, spend | data.buildings, data.dmap, data.umap, params.sign |
| ACTION_3027 | camp.pk_arena_start | send_camp_pk_arena_start | 1 | action, buildings_worth, ffid, fid, wids, wolfs_worth | data, params.action, params.ffid, params.fid |
| ACTION_3028 | camp.pk_arena_done | send_camp_pk_arena_done | 1 | fid, sign, spend | data.buildings, data.dmap, data.umap, params.sign |
| ACTION_3029 | camp.use_exp_tower | send_camp_use_exp_tower | 1 | expid, place, tName, tValue, type | data, data.[_place], params.expid, params.place, params.tName, params.tValue, params.type |
| ACTION_3030 | camp.get_arena_gifts | send_camp_get_arena_gifts | 2 | — | data |
| ACTION_3031 | camp.add_bomb_on_wall | send_camp_add_trap_on_wall | 1 | bomb_id, place | params.bomb_id |
| ACTION_3032 | camp.remove_bomb_on_wall | send_camp_remove_trap_on_wall | 1 | place | — |
| ACTION_3033 | camp.read_manors_log | send_camp_read_manors_log | 1 | fid | data, params.fid |
| ACTION_3034 | camp.help_create_mine | send_camp_help_create_mine | 1 | fid | data, data.aid_reward, data.mine |
| ACTTON_4001 | user.get_invite_costcoin_gift | send_invite_costcoin_gift | 4 | g_num, gtype | data |
| ACTTON_4002 | user.get_invite_costcoin | send_invite_costcoin | 1 | — | data.days |
| ACTION_4011 | camp.del_gem | send_camp_del_gem | 1 | place | data.lev |
| ACTION_4012 | umap.del_gem | send_umap_del_gem | 1 | place | data.lev |
| ACTION_4013 | dmap.del_gem | send_dmap_del_gem | 1 | place | data.lev |
| ACTION_4021 | camp.get_gem | send_camp_get_gem | 1 | place | — |
| ACTION_4022 | umap.get_gem | send_umap_get_gem | 1 | place | — |
| ACTION_4023 | dmap.get_gem | send_dmap_get_gem | 1 | place | — |
| ACTION_5001 | user.grow_award_log | select_grow_award_log | 1 | — | data |
| ACTION_5002 | user.grow_level_award | select_grow_level_award | 1 | level_type | data |
