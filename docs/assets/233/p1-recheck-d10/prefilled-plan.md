# 已填流计划缓存的失效检查

在候选的 `broker.rs` 模块末尾追加以下临时测试。输入是一份没有线路、画质、账号或地址的 `StreamPlan`。

```rust
#[cfg(test)]
mod prefilled_cache_check {
    use super::*;

    #[test]
    fn clear_groups_removes_prefilled_plan_and_preserves_cooldown() {
        let broker = StreamBroker::new();
        let room = RoomRef {
            platform: "fixture".into(),
            room_key: "local".into(),
            canonical_url: String::new(),
            input: String::new(),
        };
        let key = StreamKey::new(&room, 0);
        let gate = room_gate(&room);
        let plan = Arc::new(StreamPlan {
            groups: Vec::new(),
            qualities: Vec::new(),
        });
        let (epoch_before, attempts_before, until_before) = {
            let mut state = broker.inner.lock().unwrap();
            state.groups.insert(
                key.clone(),
                Cached { at: Instant::now(), value: Arc::clone(&plan) },
            );
            broker.note_failure(&mut state, &gate, &PlatformError::Network("fixture".into()));
            let failure = state.failures.get(&gate).unwrap();
            (state.epoch, failure.attempts, failure.until)
        };

        assert!(Arc::ptr_eq(&broker.cached_plan(&key).unwrap(), &plan));
        assert!(broker.backoff_error(&gate).is_some());
        println!("before: plan_hit=true, cooldown_active=true");

        broker.clear_groups();

        assert!(broker.cached_plan(&key).is_none());
        assert!(broker.backoff_error(&gate).is_some());
        let state = broker.inner.lock().unwrap();
        assert!(!state.groups.contains_key(&key));
        assert_eq!(state.epoch, epoch_before.wrapping_add(1));
        let failure = state.failures.get(&gate).unwrap();
        assert_eq!((failure.attempts, failure.until), (attempts_before, until_before));
        println!("after: plan_hit=false, entry_removed=true, epoch_advanced=true, cooldown_active=true, attempts_and_deadline_unchanged=true");
    }
}
```
