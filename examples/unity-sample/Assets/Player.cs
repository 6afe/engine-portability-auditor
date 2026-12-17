using UnityEngine;
public class Player : MonoBehaviour {
  Rigidbody rb;
  void Update(){ if (Input.GetKey(KeyCode.Space)) rb.AddForce(Vector3.up); }
}
