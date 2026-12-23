//! The operations windows send to change the Spaces document. They know nothing about Spaces:
//! they add, change, remove, move and reorder items of a list by id, and set top-level values. The rules
//! about Spaces stay in the frontend, which also applies the same operations to its own copy
//! (`src/modules/spaces/lib/doc.ts`).

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

/// The document: the store file's JSON object.
pub type Doc = Map<String, Value>;

/// A list of items with a string `id`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ListKey {
    Spaces,
    Groups,
}

impl ListKey {
    fn key(self) -> &'static str {
        match self {
            Self::Spaces => "spaces",
            Self::Groups => "groups",
        }
    }
}

/// One change to the document.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Op {
    /// Adds an item at `index`, or last; an id already in the list refuses the batch.
    Insert {
        list: ListKey,
        item: Value,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        index: Option<usize>,
    },
    /// Sets the item's top-level fields; `null` removes one. A missing item is skipped: another
    /// window removed it.
    Patch {
        list: ListKey,
        id: String,
        fields: Map<String, Value>,
    },
    /// Removes the item; a missing one is skipped.
    Remove { list: ListKey, id: String },
    /// Moves the item to the end of its list; a missing one is skipped.
    MoveLast { list: ListKey, id: String },
    /// Puts these items, in this order, in the places they hold; the others keep theirs.
    Reorder { list: ListKey, ids: Vec<String> },
    /// Sets a Space's saved tabs.
    SetState { id: String, state: Value },
    /// Removes a Space's saved tabs.
    RemoveState { id: String },
    /// Sets a top-level value that is neither a list nor a Space's tabs; `null` removes it.
    Set { key: String, value: Value },
}

/// The key a Space's saved tabs are kept under.
fn state_key(id: &str) -> String {
    format!("state:{id}")
}

/// Applies every operation, or none: on an error the document is left as it was.
pub fn apply_all(doc: &mut Doc, ops: &[Op]) -> Result<(), String> {
    let mut next = doc.clone();
    for op in ops {
        apply(&mut next, op)?;
    }
    *doc = next;
    Ok(())
}

fn apply(doc: &mut Doc, op: &Op) -> Result<(), String> {
    match op {
        Op::Insert { list, item, index } => {
            let id = item_id(item).ok_or("an inserted item needs a string id")?;
            let items = list_mut(doc, *list)?;
            if position(items, id).is_some() {
                return Err(format!("{} already has {id}", list.key()));
            }
            let at = index.unwrap_or(items.len()).min(items.len());
            items.insert(at, item.clone());
        }
        Op::Patch { list, id, fields } => {
            let items = list_mut(doc, *list)?;
            let Some(at) = position(items, id) else {
                return Ok(());
            };
            let Value::Object(item) = &mut items[at] else {
                return Ok(());
            };
            for (key, value) in fields {
                if key == "id" {
                    return Err("an item's id cannot change".into());
                }
                if value.is_null() {
                    item.remove(key);
                } else {
                    item.insert(key.clone(), value.clone());
                }
            }
        }
        Op::Remove { list, id } => {
            let items = list_mut(doc, *list)?;
            if let Some(at) = position(items, id) {
                items.remove(at);
            }
        }
        Op::MoveLast { list, id } => {
            let items = list_mut(doc, *list)?;
            if let Some(at) = position(items, id) {
                let item = items.remove(at);
                items.push(item);
            }
        }
        Op::Reorder { list, ids } => reorder(list_mut(doc, *list)?, ids),
        Op::SetState { id, state } => {
            doc.insert(state_key(id), state.clone());
        }
        Op::RemoveState { id } => {
            doc.remove(&state_key(id));
        }
        Op::Set { key, value } => {
            if key == "spaces" || key == "groups" || key.starts_with("state:") {
                return Err(format!("{key} is not a value to set"));
            }
            if value.is_null() {
                doc.remove(key);
            } else {
                doc.insert(key.clone(), value.clone());
            }
        }
    }
    Ok(())
}

/// The list under `list`, made when missing.
fn list_mut(doc: &mut Doc, list: ListKey) -> Result<&mut Vec<Value>, String> {
    match doc
        .entry(list.key())
        .or_insert_with(|| Value::Array(Vec::new()))
    {
        Value::Array(items) => Ok(items),
        _ => Err(format!("{} is not a list", list.key())),
    }
}

fn item_id(item: &Value) -> Option<&str> {
    item.get("id")?.as_str()
}

fn position(items: &[Value], id: &str) -> Option<usize> {
    items.iter().position(|item| item_id(item) == Some(id))
}

/// Puts the listed items, in the order given, in the places they hold; unknown and repeated ids
/// are ignored.
fn reorder(items: &mut [Value], ids: &[String]) {
    let mut places = Vec::new();
    let mut moved = Vec::new();
    for id in ids {
        if let Some(at) = position(items, id) {
            if !places.contains(&at) {
                places.push(at);
                moved.push(items[at].clone());
            }
        }
    }
    places.sort_unstable();
    for (at, item) in places.into_iter().zip(moved) {
        items[at] = item;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn doc(value: Value) -> Doc {
        match value {
            Value::Object(map) => map,
            _ => unreachable!(),
        }
    }

    fn ops(value: Value) -> Vec<Op> {
        serde_json::from_value(value).unwrap()
    }

    fn ids(doc: &Doc, key: &str) -> Vec<String> {
        doc[key]
            .as_array()
            .unwrap()
            .iter()
            .map(|item| item["id"].as_str().unwrap().to_string())
            .collect()
    }

    #[test]
    fn insert_appends_or_puts_the_item_at_its_index() {
        let mut d = Doc::new();
        apply_all(
            &mut d,
            &ops(json!([
                { "op": "insert", "list": "spaces", "item": { "id": "a" } },
                { "op": "insert", "list": "spaces", "item": { "id": "b" } },
                { "op": "insert", "list": "spaces", "item": { "id": "c" }, "index": 0 },
                { "op": "insert", "list": "spaces", "item": { "id": "d" }, "index": 99 },
            ])),
        )
        .unwrap();
        assert_eq!(ids(&d, "spaces"), ["c", "a", "b", "d"]);
    }

    #[test]
    fn a_refused_operation_leaves_the_document_as_it_was() {
        let mut d = doc(json!({ "spaces": [{ "id": "a", "name": "A" }] }));
        let before = d.clone();
        let result = apply_all(
            &mut d,
            &ops(json!([
                { "op": "patch", "list": "spaces", "id": "a", "fields": { "name": "B" } },
                { "op": "insert", "list": "spaces", "item": { "id": "a" } },
            ])),
        );
        assert!(result.unwrap_err().contains("already has a"));
        assert_eq!(d, before);
    }

    #[test]
    fn insert_refuses_an_item_without_an_id() {
        let mut d = Doc::new();
        let item = json!([{ "op": "insert", "list": "groups", "item": { "name": "x" } }]);
        assert!(apply_all(&mut d, &ops(item)).is_err());
    }

    #[test]
    fn patch_sets_and_removes_fields_and_skips_a_missing_item() {
        let mut d = doc(json!({ "spaces": [{ "id": "a", "name": "A", "color": "red" }] }));
        apply_all(
            &mut d,
            &ops(json!([
                { "op": "patch", "list": "spaces", "id": "a", "fields": { "name": "B", "color": null } },
                { "op": "patch", "list": "spaces", "id": "gone", "fields": { "name": "C" } },
            ])),
        )
        .unwrap();
        assert_eq!(d["spaces"], json!([{ "id": "a", "name": "B" }]));
    }

    #[test]
    fn patch_refuses_to_change_an_id() {
        let mut d = doc(json!({ "groups": [{ "id": "a" }] }));
        let op = json!([{ "op": "patch", "list": "groups", "id": "a", "fields": { "id": "b" } }]);
        assert!(apply_all(&mut d, &ops(op)).is_err());
    }

    #[test]
    fn remove_takes_the_item_out_and_skips_a_missing_one() {
        let mut d = doc(json!({ "groups": [{ "id": "a" }, { "id": "b" }] }));
        apply_all(
            &mut d,
            &ops(json!([
                { "op": "remove", "list": "groups", "id": "a" },
                { "op": "remove", "list": "groups", "id": "a" },
            ])),
        )
        .unwrap();
        assert_eq!(ids(&d, "groups"), ["b"]);
    }

    #[test]
    fn move_last_puts_the_item_at_the_end_and_skips_a_missing_one() {
        let mut d = doc(json!({ "spaces": [{ "id": "a" }, { "id": "b" }, { "id": "c" }] }));
        let batch = ops(json!([
            { "op": "moveLast", "list": "spaces", "id": "a" },
            { "op": "moveLast", "list": "spaces", "id": "gone" },
        ]));
        apply_all(&mut d, &batch).unwrap();
        assert_eq!(ids(&d, "spaces"), ["b", "c", "a"]);
    }

    #[test]
    fn reorder_moves_items_within_the_places_they_hold() {
        let mut d = doc(json!({ "spaces": [
            { "id": "a1" }, { "id": "b1" }, { "id": "a2" }, { "id": "b2" }, { "id": "a3" }
        ] }));
        apply_all(
            &mut d,
            &ops(json!([
                { "op": "reorder", "list": "spaces", "ids": ["a3", "gone", "a1", "a3", "a2"] },
            ])),
        )
        .unwrap();
        assert_eq!(ids(&d, "spaces"), ["a3", "b1", "a1", "b2", "a2"]);
    }

    #[test]
    fn states_are_set_and_removed_by_space() {
        let mut d = Doc::new();
        let tabs = json!({ "tabs": [], "activeTabIndex": 0 });
        apply_all(
            &mut d,
            &ops(json!([
                { "op": "setState", "id": "a", "state": tabs },
                { "op": "setState", "id": "b", "state": tabs },
                { "op": "removeState", "id": "a" },
            ])),
        )
        .unwrap();
        assert_eq!(d, doc(json!({ "state:b": tabs })));
    }

    #[test]
    fn set_changes_a_value_but_not_a_list_or_tabs() {
        let mut d = Doc::new();
        let set = json!([{ "op": "set", "key": "activeGroupId", "value": "g" }]);
        apply_all(&mut d, &ops(set)).unwrap();
        assert_eq!(d["activeGroupId"], "g");
        let unset = json!([{ "op": "set", "key": "activeGroupId", "value": null }]);
        apply_all(&mut d, &ops(unset)).unwrap();
        assert!(d.is_empty());
        for key in ["spaces", "groups", "state:a"] {
            let op = json!([{ "op": "set", "key": key, "value": [] }]);
            assert!(apply_all(&mut d, &ops(op)).is_err());
        }
    }

    #[test]
    fn a_list_that_is_not_a_list_refuses_the_batch() {
        let mut d = doc(json!({ "spaces": "nope" }));
        let op = json!([{ "op": "remove", "list": "spaces", "id": "a" }]);
        assert!(apply_all(&mut d, &ops(op)).is_err());
    }

    #[test]
    fn an_unknown_list_is_not_an_operation() {
        let op = json!([{ "op": "remove", "list": "tabs", "id": "a" }]);
        assert!(serde_json::from_value::<Vec<Op>>(op).is_err());
    }
}
