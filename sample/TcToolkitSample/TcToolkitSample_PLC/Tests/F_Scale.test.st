// Sidecar unit tests for F_Scale. Never added to the .plcproj; TwinCAT and XAE never compile them.
TEST 'maps the middle of a range'
	ASSERT_EQ(F_Scale(5.0, 0.0, 10.0), 0.5);
END_TEST

TEST 'maps the minimum to zero'
	ASSERT_EQ(F_Scale(0.0, 0.0, 10.0), 0.0);
END_TEST

TEST 'maps the maximum to one'
	ASSERT_EQ(F_Scale(10.0, 0.0, 10.0), 1.0);
END_TEST

TEST 'a zero span gives zero'
	ASSERT_EQ(F_Scale(5.0, 2.0, 2.0), 0.0);
END_TEST

TEST 'below the minimum is negative'
	ASSERT_EQ(F_Scale(-5.0, 0.0, 10.0), -0.5);
END_TEST
